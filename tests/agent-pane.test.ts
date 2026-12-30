import type {
  AgentInfo,
  CommandSpec,
  McpConnectResult,
  McpToolResult,
  On,
  UiOpenResult,
} from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import { FOLDER, RUN, entriesIn, journal, saved, textAt, type Files } from './files'
import { CONNECTED, START_INPUT } from './support'

const PIPE = '/tmp/flummux-agent.x/out'
const LIST = 'flummux-agents'

const PROMPT = `${JSON.stringify({ type: 'user', message: { content: 'Do it' } })}\n`

/** A saved agent of `folder` that was given its prompt. */
const prompted = (folder: string, id: string, meta: object): Files => ({
  ...saved(folder, id, meta),
  [`${folder}/agent-${id}.jsonl`]: { text: PROMPT, mtimeMs: 20 },
})

const PLAN = { description: 'plan #9', agentType: 'workflow-subagent' }
const WORKFLOW: Files = { ...prompted(RUN, 'a1', PLAN), ...journal(['started', 'a1']) }

const said = (text: string, isError = false): McpToolResult => ({
  content: [{ type: 'text', text }],
  isError,
})

const base64Of = (bytes: Uint8Array): string => btoa(String.fromCharCode(...bytes))

/** An ordinary subagent that failed, as Claude Code lists it. */
const FAILED: AgentInfo = {
  id: 'b1',
  description: 'greet someone',
  type: 'Explore',
  status: 'failed',
  kind: 'local_agent',
  taskStatus: 'failed',
  label: 'greet someone',
  startTime: 0,
  cwd: '/',
  tokenCount: 0,
  tokenSamples: [],
  hasRow: true,
}

type Options = {
  readonly files?: Files
  readonly env?: Readonly<Record<string, string>>
  readonly transcriptPath?: string
  readonly connection?: McpConnectResult
  /** The agents Claude Code still keeps. */
  readonly kept?: AgentInfo[]
  readonly split?: McpToolResult
  readonly opened?: UiOpenResult
}

/** What the mod reaches, with what a test looks at recorded. */
const world = (
  on: On,
  {
    files = { ...WORKFLOW },
    env = { FLUMMUX_PANE: '%3' },
    transcriptPath = `${FOLDER}.jsonl`,
    connection = CONNECTED,
    kept = [],
    split = said('{"pane":"%5"}'),
    opened = { isPlaced: true },
  }: Options = {},
) => {
  const clock = mock.clock(on)
  mock.env(on, env)
  /** The events a test has denied, by name. */
  const denied = new Set<string>()
  const commands: CommandSpec[] = []
  const lists: unknown[] = []
  const splits: unknown[] = []
  /** What was run to its end, and what was left running. */
  const runs: (readonly string[])[] = []
  const writers: (readonly string[])[] = []
  const reached: string[] = []
  const sends: string[] = []
  const toasts: string[] = []
  const answer = <T>(event: string, value: () => T): { value: T } | { deny: string } => {
    reached.push(event)

    return denied.has(event) ? { deny: `${event} is not allowed` } : { value: value() }
  }

  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('command.register', (_, e) =>
    answer('command.register', () => {
      commands.push(e)

      return { command: e.name }
    }),
  )
  on('mcp.connect', () => answer('mcp.connect', () => connection))
  on('mcp.call', (_, e) => {
    if (e.tool !== 'split-window') return { value: said('{}') }
    splits.push(e.args)

    return { value: split }
  })
  on('session.info', () => answer('session.info', () => ({ transcriptPath })))
  on('agent.list', () => ({ value: kept }))
  on('fs.list', (_, e) => {
    try {
      return answer('fs.list', () => entriesIn(files, e.path))
    } catch (error) {
      return { deny: String(error) }
    }
  })
  on('fs.read', (_, e) => {
    try {
      const text = textAt(files, e.path)
      const offset = e.offset ?? 0

      return {
        value:
          e.as === 'text'
            ? text
            : { base64: base64Of(new TextEncoder().encode(text).slice(offset)) },
      }
    } catch (error) {
      return { deny: String(error) }
    }
  })
  on('ui.open', (_, e) =>
    answer('ui.open', () => {
      lists.push(e)

      return opened
    }),
  )
  on('ui.close', () => answer('ui.close', () => undefined))
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('process.run', (_, e) =>
    answer('process.run', () => {
      runs.push(e.argv)

      return {
        exitCode: 0,
        stdout: PIPE,
        stderr: '',
        isStdoutTruncated: false,
        isStderrTruncated: false,
      }
    }),
  )
  on('process.open', (_, e) =>
    answer('process.open', () => {
      writers.push(e.argv)

      return { pid: 1 }
    }),
  )
  on('process.send', (_, e) =>
    answer('process.send', () => {
      sends.push(e.text)
    }),
  )
  on('process.end', () => answer('process.end', () => undefined))
  on('process.close', () => answer('process.close', () => undefined))

  return { clock, files, denied, commands, lists, splits, runs, writers, reached, sends, toasts }
}

/** Runs the command as the person types it. */
const command = async ($: Engine) =>
  $.command.run({
    command: 'agent-pane',
    args: '',
    origin: { kind: 'composer' },
    presentation: { isFullscreen: false, columns: 120 },
  })

const mountList = async ($: Engine) =>
  $.ui.mount({
    plugin: 'flummux',
    component: 'Pane',
    requestId: LIST,
    surface: 'terminal',
    props: {
      title: 'Agents',
      isFocused: true,
      bodyColumns: 80,
      placement: 'inline',
      scroll: { offset: 0, bodyRows: 12 },
      view: {},
    },
  })

/** Picks the agent `id` in the list that is open. */
const select = async ($: Engine, id: string): Promise<void> => {
  const list = await mountList($)
  await list.select({ key: 'agent', value: id })
  await list.unmount()
}

/** Runs the command and picks the agent `id` in its list. */
const pick = async ($: Engine, id: string): Promise<void> => {
  await command($)
  await select($, id)
}

/** Starts a session, picks the agent `a1` in it, and gives what the mod reached. */
const picked = async ($: Engine, on: On, options?: Options): Promise<ReturnType<typeof world>> => {
  const beneath = world(on, options)
  await $.session.start(START_INPUT)
  await pick($, 'a1')
  await beneath.clock.settle()

  return beneath
}

const REFUSED: Options = { split: said('pane.split denied: no', true) }

const optionsOf = async ($: Engine): Promise<unknown> => {
  const list = await mountList($)
  const drawn = await list.find({ type: 'Select', key: 'agent' })
  await list.unmount()

  return drawn?.props['options']
}

test('the command runs during a turn', async ($, on) => {
  const { commands } = world(on)
  await $.session.start(START_INPUT)

  expect(commands).toHaveLength(1)
  expect(commands[0]).toMatchObject({ name: 'agent-pane', immediate: true })
})

test("a workflow's agent is picked, opened and followed to its end", async ($, on) => {
  const { clock, files, splits, sends, reached, toasts } = world(on)
  await $.session.start(START_INPUT)
  expect(await command($)).toEqual({})
  expect(await optionsOf($)).toEqual([
    { value: 'a1', label: 'plan #9 · running · workflow-subagent' },
  ])

  await select($, 'a1')
  await clock.settle()
  expect(splits).toEqual([
    {
      direction: 'horizontal',
      command: ['/bin/sh', '-c', expect.any(String), 'flummux-agent', PIPE],
    },
  ])
  expect(sends).toEqual(['=== Agent: plan #9\n\n=== Prompt\nDo it\n\n'])

  Object.assign(files, journal(['started', 'a1'], ['result', 'a1']))
  await clock.advance(1000)
  await clock.advance(1000)
  expect(sends.slice(1)).toEqual(['=== The agent has ended: finished\n'])
  expect(reached.at(-1)).toBe('process.end')
  expect(toasts).toEqual([])
})

test('an ordinary subagent is picked and opened', async ($, on) => {
  const { clock, splits, sends } = world(on, {
    files: prompted(`${FOLDER}/subagents`, 'b1', {
      description: 'greet someone',
      agentType: 'Explore',
    }),
    kept: [FAILED],
  })
  await $.session.start(START_INPUT)
  await command($)
  expect(await optionsOf($)).toEqual([{ value: 'b1', label: 'greet someone · failed · Explore' }])

  await pick($, 'b1')
  await clock.advance(1000)
  expect(splits).toHaveLength(1)
  expect(sends).toEqual([
    '=== Agent: greet someone\n\n=== Prompt\nDo it\n\n',
    '=== The agent has ended: failed\n',
  ])
})

test('the list opens with the keyboard on it, and Escape closes it', async ($, on) => {
  const { lists } = world(on)
  await $.session.start(START_INPUT)
  await command($)

  expect(lists).toHaveLength(1)
  expect(lists[0]).toMatchObject({ id: LIST, focus: true, closeOnEscape: true })
})

/** Makes a pipe that only the person can open, in a folder of its own. */
const MAKES_PIPE = [
  '/bin/sh',
  '-c',
  'd=$(mktemp -d "${TMPDIR:-/tmp}/flummux-agent.XXXXXX") || exit 1; mkfifo -m 600 "$d/out" || { rmdir "$d"; exit 1; }; printf %s "$d/out"',
]

test("an agent's text goes through a private pipe, which the pane removes", async ($, on) => {
  const { runs, writers } = await picked($, on)

  expect(runs).toEqual([MAKES_PIPE])
  expect(writers).toEqual([['/bin/sh', '-c', 'exec cat >"$1"', 'flummux-agent', PIPE]])
})

test("a refused pane's pipe is removed with its folder, and nothing else", async ($, on) => {
  const { runs } = await picked($, on, REFUSED)

  expect(runs).toEqual([MAKES_PIPE, ['/bin/rm', '-rf', '/tmp/flummux-agent.x']])
})

/** Runs the command where no list may open, and gives its answer. */
const answerWithoutList = async (
  $: Engine,
  { reached }: ReturnType<typeof world>,
  start: Parameters<Engine['session']['start']>[0] = START_INPUT,
): Promise<string | undefined> => {
  await $.session.start(start)
  const { text } = await command($)
  expect(reached).not.toContain('ui.open')
  expect(reached).not.toContain('process.run')

  return text
}

test('a session that saves no transcripts is told so', async ($, on) => {
  const beneath = world(on, { transcriptPath: '' })

  expect(await answerWithoutList($, beneath)).toBe(
    'This session saves no transcripts, so its agents cannot be shown.',
  )
  expect(beneath.reached).not.toContain('fs.list')
})

test('a session without agents says so', async ($, on) => {
  expect(await answerWithoutList($, world(on, { files: {} }))).toBe('This session has no agents.')
})

const UNAVAILABLE = 'Agents cannot be opened in a flummux pane: '

test('a headless session is told why', async ($, on) => {
  const beneath = world(on)
  const start = { ...START_INPUT, surface: null, isInteractive: false }

  expect(await answerWithoutList($, beneath, start)).toBe(
    `${UNAVAILABLE}this session is not interactive`,
  )
  expect(beneath.reached).not.toContain('fs.list')
})

test('a session outside flummux is told why', async ($, on) => {
  const beneath = world(on, { env: {} })

  expect(await answerWithoutList($, beneath)).toBe(
    `${UNAVAILABLE}Claude Code does not run in a flummux pane`,
  )
  expect(beneath.reached).not.toContain('fs.list')
})

test('a session without a bridge is told why', async ($, on) => {
  const connection = { isConnected: false, reason: 'disabled', message: 'turned off' } as const
  const beneath = world(on, { connection })

  expect(await answerWithoutList($, beneath)).toBe(`${UNAVAILABLE}turned off`)
  expect(beneath.reached).not.toContain('fs.list')
})

test('labels are cleaned in the list and in a toast', async ($, on) => {
  const description = '\u001b[31mplan\u001b[0m\n#9'
  const { clock, splits, toasts } = world(on, {
    files: { ...WORKFLOW, ...prompted(RUN, 'a1', { ...PLAN, description }) },
    split: said('no room', true),
  })
  await $.session.start(START_INPUT)
  await command($)
  expect(await optionsOf($)).toEqual([
    { value: 'a1', label: 'plan #9 · running · workflow-subagent' },
  ])

  await pick($, 'a1')
  await clock.settle()
  expect(toasts).toEqual(['could not open plan #9 in a pane: no room'])
  expect(splits).toHaveLength(1)
  expect(JSON.stringify(splits)).not.toContain('plan')
})

test('a refusal is toasted each time', async ($, on) => {
  const { clock, toasts } = await picked($, on, REFUSED)
  await pick($, 'a1')
  await clock.settle()

  const refusal = 'could not open plan #9 in a pane: pane.split denied: no'
  expect(toasts).toEqual([refusal, refusal])
})

test('a command that fails says why', async ($, on) => {
  const { denied, splits, reached } = world(on)
  await $.session.start(START_INPUT)

  for (const event of ['mcp.connect', 'session.info', 'fs.list', 'ui.open']) {
    denied.clear()
    denied.add(event)
    const { text } = await command($)
    expect(text).toStartWith("could not list this session's agents: ")
    expect(text).toContain(`${event} is not allowed`)
  }
  expect(splits).toEqual([])
  expect(reached).not.toContain('process.run')
})

test('a list that cannot be placed is told', async ($, on) => {
  const opened = { isPlaced: false, reason: 'the terminal is too narrow' } as const
  const { reached } = world(on, { opened })
  await $.session.start(START_INPUT)

  expect((await command($)).text).toBe(
    "could not list this session's agents: the terminal is too narrow",
  )
  expect(reached.at(-1)).toBe('ui.close')
})

test('a list that cannot be closed does not stop the pick', async ($, on) => {
  const { clock, denied, splits, toasts } = world(on)
  await $.session.start(START_INPUT)
  await command($)
  denied.add('ui.close')
  await select($, 'a1')
  await clock.settle()

  expect(splits).toHaveLength(1)
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toStartWith('could not close the list of agents: ')
})

test('nothing opens until an agent is picked', async ($, on) => {
  const { clock, splits, reached } = world(on)
  await $.session.start(START_INPUT)
  await command($)
  await clock.advance(5000)

  expect(splits).toEqual([])
  expect(reached.filter(event => event.startsWith('process.'))).toEqual([])
})

test('a command that cannot be added is told and breaks nothing', async ($, on) => {
  const { clock, denied, toasts } = world(on)
  denied.add('command.register')

  expect(await $.session.start(START_INPUT)).toEqual({ cwd: '/' })
  await clock.settle()
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toStartWith('could not add /agent-pane: ')
})
