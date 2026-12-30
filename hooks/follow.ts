import type { McpToolResult } from 'claude-code'
import type { AgentState } from './agents'
import type { Call } from './box'
import { failureNotice } from './notice'
import { isRecord, jsonOf, textOf } from './result'
import { entryOf, lineReader, plain, type Entry, type ReadBytes } from './transcript'

/** The mod's end of the pipe whose other end the pane prints. */
type Pipe = {
  /** Rejects once the pane is gone, or when Claude Code refuses the text. */
  readonly write: (text: string) => Promise<void>
  /** The pane gets what was written, then the end. */
  readonly end: () => Promise<void>
  /** Stops the writer, also one whose pipe no pane has opened. */
  readonly close: () => Promise<void>
}

/** What opening and following one agent takes. */
export type World = {
  readonly call: Call
  /** Reads the agent's transcript. */
  readonly read: ReadBytes
  readonly state: () => Promise<AgentState>
  /** Makes a named pipe in a folder of its own, and gives its path. */
  readonly makePipe: () => Promise<string>
  /** Removes the pipe and its folder. */
  readonly removePipe: (path: string) => Promise<void>
  readonly openPipe: (path: string) => Promise<Pipe>
  readonly sleep: (ms: number) => Promise<void>
}

/**
 * Opens an agent in a flummux pane and follows it there. It resolves to what to
 * tell the person, if anything. It never rejects, and does not wait for the
 * agent to end. The label is told as it is given.
 */
export type Opener = (
  agent: { readonly id: string; readonly label: string },
  world: World,
) => Promise<string | undefined>

/**
 * What runs in the pane. It takes the pipe's path as its argument, removes the
 * pipe once it is open, and prints lines to the normal screen, so flummux
 * scrolls and searches them. `tail` keeps the pane until the person closes it.
 */
const SCRIPT = `stty -echo 2>/dev/null
exec <"$1" || exit 1
rm -f "$1"
rmdir "\${1%/*}"
cat
printf '%s\\n' '=== No more output. Close this pane, or press Ctrl-C in it.'
exec tail -f /dev/null`

/** How long to wait between looks at an agent that still runs, in milliseconds. */
const LOOK_MS = 1000

/**
 * The most characters written at once. Claude Code takes 4 MiB a call, and a
 * character is four bytes at most.
 */
const PIECE = /[^]{1,500000}/gu

const NOTHING =
  'nothing the mod can read is saved for it. It may have just started, or this Claude Code saves agents in another way'

/** What one look at a transcript found. */
type Look = { readonly entries: readonly Entry[]; readonly isAtEnd: boolean }

const shown = (entry: Entry): string =>
  entry.kind === 'work'
    ? entry.text
    : entry.kind === 'unreadable'
      ? '=== A saved line that this mod cannot read\n\n'
      : ''

/** Looks until some of the agent's work is found. Rejects when the file holds none. */
const firstWork = async (
  look: () => Promise<Look>,
  before: readonly Entry[] = [],
): Promise<Look> => {
  const { entries, isAtEnd } = await look()
  const all = [...before, ...entries]
  if (all.some(({ kind }) => kind === 'work')) return { entries: all, isAtEnd }
  if (isAtEnd) throw new Error(NOTHING)

  return firstWork(look, all)
}

/** The pane that a `split-window` result names. Throws when it names none. */
const paneOf = (result: McpToolResult): string => {
  if (result.isError) throw new Error(textOf(result))
  const answer = jsonOf(result)
  const pane = isRecord(answer) ? answer['pane'] : undefined
  if (typeof pane !== 'string') throw new Error('flummux did not say which pane it made')

  return pane
}

/**
 * Whether `pane` is still there, in any window or session. When flummux does
 * not say, it is taken to be, so that no second pane is opened for an agent.
 */
const isThere = async (call: Call, pane: string): Promise<boolean> => {
  try {
    const result = await call('list-panes', { all: true })
    const answer = result.isError ? undefined : jsonOf(result)
    const panes = isRecord(answer) ? answer['panes'] : undefined

    return (
      !Array.isArray(panes) ||
      panes.some((it: unknown) => isRecord(it) && it['pane'] === pane && it['dead'] !== true)
    )
  } catch {
    return true
  }
}

/**
 * Writes `first` and what later looks find, until the agent has ended. The last
 * look comes after its end is known, so lines saved just before it are not lost.
 */
const follow = async (
  first: string,
  isFirstAtEnd: boolean,
  look: () => Promise<Look>,
  { state, sleep, write }: Pick<World, 'state' | 'sleep'> & Pick<Pipe, 'write'>,
): Promise<void> => {
  const send = async (text: string): Promise<void> => {
    for (const piece of plain(text).match(PIECE) ?? []) await write(piece)
  }
  let text = first
  let isAtEnd = isFirstAtEnd
  let ended: AgentState | undefined
  for (;;) {
    await send(text)
    if (isAtEnd) {
      if (ended !== undefined) return send(`=== The agent has ended: ${ended}\n`)
      const now = await state().catch((): AgentState => 'running')
      ended = now === 'running' ? undefined : now
      await sleep(LOOK_MS)
    }
    try {
      const found = await look()
      text = found.entries.map(shown).join('')
      isAtEnd = found.isAtEnd
    } catch (error) {
      return send(`=== ${failureNotice('read on')(error)}\n`)
    }
  }
}

/** Opens a pane on the agent, starts following it there, and gives the pane. */
const open = async (label: string, world: World): Promise<string> => {
  const next = lineReader(world.read)
  const look = async (): Promise<Look> => {
    const { lines, isAtEnd } = await next()

    return { entries: lines.map(entryOf), isAtEnd }
  }
  const { entries, isAtEnd } = await firstWork(look)
  const path = await world.makePipe()
  let pipe: Pipe | undefined
  try {
    // Before the pane is made: a pane whose writer never came would stay blank.
    pipe = await world.openPipe(path)
    const { write, end } = pipe
    const pane = paneOf(
      await world.call('split-window', {
        direction: 'horizontal',
        command: ['/bin/sh', '-c', SCRIPT, 'flummux-agent', path],
      }),
    )
    const first = `=== Agent: ${label}\n\n${entries.map(shown).join('')}`
    const over = (): undefined => undefined
    void follow(first, isAtEnd, look, { ...world, write })
      .catch(async (error: unknown) =>
        write(plain(`\n=== ${failureNotice('show the rest')(error)}\n`)),
      )
      .catch(over)
      .then(end)
      .catch(over)

    return pane
  } catch (error) {
    await Promise.allSettled([pipe?.close(), world.removePipe(path)])
    throw error
  }
}

/** An opener for one session, which remembers which pane shows which agent. */
export const opener = (): Opener => {
  const opening = new Set<string>()
  const panes = new Map<string, string>()

  return async ({ id, label }, world) => {
    if (opening.has(id)) return `${label} is being opened already`
    opening.add(id)
    try {
      const known = panes.get(id)
      if (known !== undefined && (await isThere(world.call, known))) {
        return `${label} is already open, in flummux pane ${known}`
      }
      panes.delete(id)
      panes.set(id, await open(label, world))

      return undefined
    } catch (error) {
      return failureNotice(`open ${label} in a pane`)(error)
    } finally {
      opening.delete(id)
    }
  }
}
