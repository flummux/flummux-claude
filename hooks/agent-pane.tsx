import type { EngineInterface, On } from 'claude-code'
import { sessionAgents, statesIn, type SessionAgent, type Source } from './agents'
import type { Call } from './box'
import { opener, type World } from './follow'
import { failureNotice } from './notice'
import { reachPane } from './pane'
import { CHUNK, plain, type ReadBytes } from './transcript'

const COMMAND = 'agent-pane'

/** The list's pane. Plugins share these ids, so it is one no other is likely to use. */
const LIST = 'flummux-agents'

const MAKE_PIPE =
  'd=$(mktemp -d "${TMPDIR:-/tmp}/flummux-agent.XXXXXX") || exit 1; mkfifo -m 600 "$d/out" || { rmdir "$d"; exit 1; }; printf %s "$d/out"'

/** What was found when the command ran, for the list to show and open. */
type Found = {
  readonly call: Call
  readonly source: Source
  readonly agents: readonly SessionAgent[]
}

/** Text from an agent, cleaned and on one line, as the list and the toasts show it. */
const oneLine = (text: string): string => plain(text).replace(/\s+/g, ' ').trim()

const bytesOf =
  ($: EngineInterface, path: string): ReadBytes =>
  async offset => {
    const { base64 } = await $.fs.read(path, { as: 'bytes', offset, length: CHUNK })

    return Uint8Array.from(atob(base64), character => character.charCodeAt(0))
  }

const sourceOf = ($: EngineInterface, transcriptPath: string): Source => ({
  folder: transcriptPath.replace(/\.jsonl$/, ''),
  list: async path => $.fs.list(path),
  read: async path => $.fs.read(path),
  bytes: path => bytesOf($, path),
  kept: async () => $.agent.list(),
})

/** What a command printed. Rejects when it failed. */
const outputOf = async ($: EngineInterface, argv: readonly string[]): Promise<string> => {
  const { exitCode, stdout, stderr } = await $.process.run(argv)
  if (exitCode !== 0) throw new Error(`${argv[0] ?? ''} failed: ${stderr.trim()}`)

  return stdout
}

const worldOf = ($: EngineInterface, { call, source }: Found, agent: SessionAgent): World => {
  const look = statesIn(source, agent.run)

  return {
    call,
    read: source.bytes(agent.path),
    state: async () => (await look())(agent),
    makePipe: async () => outputOf($, ['/bin/sh', '-c', MAKE_PIPE]),
    removePipe: async path => {
      await outputOf($, ['/bin/rm', '-rf', path.slice(0, path.lastIndexOf('/'))])
    },
    openPipe: async path => {
      const argv = ['/bin/sh', '-c', 'exec cat >"$1"', 'flummux-agent', path]
      const { token } = await $.process.open({ argv })

      return {
        write: async text => $.process.send({ token, text }),
        end: async () => $.process.end({ token }),
        close: async () => $.process.close({ token }),
      }
    },
    sleep: async ms => $.clock.sleep(ms),
  }
}

/** The session's agents and how to open one, or why there is nothing to choose from. */
const find = async (
  $: EngineInterface,
  isInteractive: Promise<boolean>,
): Promise<Found | string> => {
  const reached = await reachPane($, isInteractive)
  if ('reason' in reached) return `Agents cannot be opened in a flummux pane: ${reached.reason}`
  const { transcriptPath } = await $.session.info()
  if (transcriptPath === '') {
    return 'This session saves no transcripts, so its agents cannot be shown.'
  }
  const source = sourceOf($, transcriptPath)
  const agents = await sessionAgents(source)

  return agents.length === 0
    ? 'This session has no agents.'
    : { call: reached.call, source, agents }
}

/** Opens the list anew. Rejects when Claude Code has no place to show it. */
const showList = async ($: EngineInterface): Promise<void> => {
  await $.ui.close({ id: LIST })
  const opened = await $.ui.open({
    id: LIST,
    title: 'Agents',
    focus: true,
    closeOnEscape: true,
    rows: 12,
  })
  if (opened.isPlaced) return
  await $.ui.close({ id: LIST })
  throw new Error(opened.reason)
}

/** Adds the slash command. A failure is told in a toast. */
export async function offerAgentPane($: EngineInterface): Promise<void> {
  try {
    await $.command.register({
      name: COMMAND,
      description: "Open one of this session's agents in a flummux pane",
      immediate: true,
    })
  } catch (error) {
    $.ui.toast(failureNotice(`add /${COMMAND}`)(error))
  }
}

/** Serves the command: it lists the session's agents, and the one picked opens in a pane. */
export const serveAgentPane = (on: On, isInteractive: Promise<boolean>): void => {
  const open = opener()
  let found: Found | undefined

  on('command.run', { command: COMMAND }, async $ => {
    try {
      const answer = await find($, isInteractive)
      if (typeof answer === 'string') return { text: answer }
      found = answer
      await showList($)

      return {}
    } catch (error) {
      return { text: failureNotice("list this session's agents")(error) }
    }
  })

  on('ui.render', { component: 'Pane', requestId: LIST }, async ($, e, next) => {
    if (found === undefined) return next(e)
    const listed = found
    const { Select } = $.ui.resolve(e)
    const onSelect = (id: string): void => {
      const agent = listed.agents.find(it => it.id === id)
      if (agent === undefined) return
      void $.ui.close({ id: LIST }).catch((error: unknown) => {
        $.ui.toast(failureNotice('close the list of agents')(error))
      })
      const label = oneLine(agent.label)
      void open({ id, label }, worldOf($, listed, agent)).then(notice => {
        if (notice !== undefined) $.ui.toast(notice)
      })
    }

    return (
      <Select
        key="agent"
        label="Open which agent?"
        autoFocus
        options={listed.agents.map(({ id, label, state, type }) => ({
          value: id,
          label: `${oneLine(label)} · ${state} · ${oneLine(type)}`,
        }))}
        onSelect={onSelect}
      />
    )
  })
}
