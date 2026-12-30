import type { McpConnectResult, McpToolResult, On, SessionState } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import type { Call } from '../hooks/box'
import { reportedFor, reporter } from '../hooks/report'
import { CONNECTED, START_INPUT, connected } from './support'

const BUSY: SessionState = { status: 'busy' }
const IDLE: SessionState = { status: 'idle' }
const PERMISSION: SessionState = { status: 'waiting', waitingFor: 'permission prompt' }
const DIALOG: SessionState = { status: 'waiting', waitingFor: 'dialog open' }

type Reply = { value: McpToolResult } | { deny: string }

const TAKEN: Reply = { value: { content: [], isError: false } }

const refused = (text: string): Reply => ({
  value: { content: [{ type: 'text', text }], isError: true },
})

type World = {
  readonly env?: Readonly<Record<string, string>>
  /** What flummux answers to a report of `state`. */
  readonly reply?: (state: unknown) => Reply | Promise<Reply>
  /** What flummux answers to a highlight. */
  readonly highlight?: Reply
}

/** flummux beneath the mod, recording the arguments of each report and highlight, and the toasts. */
const world = (
  on: On,
  { env = { FLUMMUX_PANE: '%3' }, reply = () => TAKEN, highlight = TAKEN }: World = {},
) => {
  const clock = mock.clock(on)
  mock.env(on, env)
  const reports: unknown[] = []
  const highlights: unknown[] = []
  const toasts: string[] = []
  on('mcp.call', async (_, e) => {
    if (e.tool === 'report-state') {
      reports.push(e.args)

      return reply(e.args['state'])
    }
    highlights.push(e.args)

    return highlight
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  return { clock, reports, highlights, toasts }
}

/** Starts a session, then raises each state once flummux has heard the one before. */
const play = async (
  $: Engine,
  { clock }: ReturnType<typeof world>,
  states: readonly SessionState[],
): Promise<void> => {
  await $.session.start(START_INPUT)
  await clock.settle()
  for (const state of states) {
    expect(await $.session.state(state)).toEqual({ status: state.status })
    await clock.settle()
  }
}

/** What flummux hears for these states, in order. */
const reported = (...states: readonly string[]) => states.map(state => ({ state }))

test('each state of the session is reported in flummux’s words', () => {
  expect(reportedFor(BUSY)).toBe('working')
  expect(reportedFor(IDLE)).toBe('idle')
  const prompts = [
    'permission prompt',
    'input needed',
    'goal proposal',
    'sandbox request',
    'worker request',
  ] as const
  expect(prompts.map(waitingFor => reportedFor({ status: 'waiting', waitingFor }))).toEqual(
    prompts.map(() => 'waiting'),
  )
})

test('a dialog the person opened is not reported', () => {
  expect(reportedFor(DIALOG)).toBe(undefined)
})

test('a new session reports idle once and then each change', async ($, on) => {
  const beneath = world(on)
  connected(on)
  await play($, beneath, [BUSY, BUSY, PERMISSION, DIALOG, BUSY, DIALOG, IDLE, IDLE])

  expect(beneath.reports).toEqual(reported('idle', 'working', 'waiting', 'working', 'idle'))
  expect(beneath.toasts).toEqual([])
})

test('a session outside a flummux pane reports nothing and is told nothing', async ($, on) => {
  const beneath = world(on, { env: {} })
  connected(on)
  await play($, beneath, [BUSY, PERMISSION])

  expect(beneath.reports).toEqual([])
  expect(beneath.toasts).toEqual([])
})

const IMPOSSIBLE: readonly (readonly [name: string, reply: Reply])[] = [
  [
    'a flummux without the tool is asked once and nothing is told',
    {
      deny: '$.mcp.call: no connected MCP tool "report-state" on a server named "plugin:flummux:flummux"',
    },
  ],
  [
    'a bridge that no longer has the tool is asked once and nothing is told',
    refused('there is no tool named "report-state"'),
  ],
  [
    'a flummux server without this pane is asked once and nothing is told',
    refused('no pane to report a state for: this agent was not started inside a pane'),
  ],
]

for (const [name, reply] of IMPOSSIBLE) {
  test(name, async ($, on) => {
    const beneath = world(on, { reply: () => reply })
    connected(on)
    await play($, beneath, [BUSY, PERMISSION])

    expect(beneath.reports).toEqual(reported('idle'))
    expect(beneath.toasts).toEqual([])
  })
}

test('a policy refusal is told once, and stops neither reports nor highlights', async ($, on) => {
  const denial = 'agent.state denied: agents may not run this command: denied in [agents] deny'
  const beneath = world(on, { reply: () => refused(denial) })
  connected(on)
  await play($, beneath, [BUSY, IDLE])

  expect(beneath.reports).toEqual(reported('idle', 'working', 'idle'))
  expect(beneath.highlights).toEqual([{ duration: 3 }])
  expect(beneath.toasts).toEqual([`could not tell flummux what Claude is doing: ${denial}`])
})

test('a person who declines to confirm a report is told once and not asked again', async ($, on) => {
  const beneath = world(on, { reply: () => refused('agent.state denied: the user refused it') })
  connected(on)
  await play($, beneath, [BUSY, PERMISSION])

  expect(beneath.reports).toEqual(reported('idle'))
  expect(beneath.toasts).toEqual([
    'could not tell flummux what Claude is doing: agent.state denied: the user refused it',
  ])
})

test('a refused highlight does not stop reports', async ($, on) => {
  const beneath = world(on, { highlight: refused('pane.highlight denied: no') })
  connected(on)
  await play($, beneath, [PERMISSION, BUSY])

  expect(beneath.reports).toEqual(reported('idle', 'waiting', 'working'))
  expect(beneath.toasts).toEqual(['flummux did not highlight this pane: pane.highlight denied: no'])
})

test('a call that fails is told once and the next change is tried', async ($, on) => {
  const beneath = world(on, { reply: () => ({ deny: 'not here' }) })
  connected(on)
  await play($, beneath, [BUSY])

  expect(beneath.reports).toEqual(reported('idle', 'working'))
  expect(beneath.toasts).toHaveLength(1)
  expect(beneath.toasts[0]).toMatch(/^could not tell flummux what Claude is doing: .*not here/)
})

test('the report at the start waits for the bridge and has the newest state', async ($, on) => {
  const { clock, reports } = world(on)
  let connect: () => void = () => undefined
  const bridge = new Promise<McpConnectResult>(resolve => {
    connect = () => {
      resolve(CONNECTED)
    }
  })
  connected(on, undefined, async () => bridge)
  await $.session.state(PERMISSION)
  await $.session.start(START_INPUT)
  await $.session.state(BUSY)
  await clock.settle()
  expect(reports).toEqual([])

  connect()
  await clock.settle()
  expect(reports).toEqual(reported('working'))
})

test('only the newest of the changes during a slow call is sent after it', async ($, on) => {
  let answer: () => void = () => undefined
  const slow = new Promise<Reply>(resolve => {
    answer = () => {
      resolve(TAKEN)
    }
  })
  const beneath = world(on, { reply: async state => (state === 'working' ? slow : TAKEN) })
  connected(on)
  await play($, beneath, [BUSY, PERMISSION, BUSY, PERMISSION, IDLE])
  expect(beneath.reports).toEqual(reported('idle', 'working'))

  answer()
  await beneath.clock.settle()
  expect(beneath.reports).toEqual(reported('idle', 'working', 'idle'))
})

test('a change undone while the bridge connects is not sent', async () => {
  const sent: unknown[] = []
  const call: Call = async (_, args) => {
    sent.push(args)

    return Promise.resolve({ content: [], isError: false })
  }
  const connect = async () => Promise.resolve(call)
  const report = reporter()
  await report(undefined, connect)
  await report('working', async () => {
    void report('idle', connect)

    return connect()
  })
  await report(undefined, connect)

  expect(sent).toEqual(reported('idle'))
})

test('a bridge that connects later gets the state of the next change', async ($, on) => {
  const { clock, reports } = world(on)
  let result: McpConnectResult = { isConnected: false, reason: 'disabled', message: 'turned off' }
  connected(on, undefined, () => result)
  await $.session.start(START_INPUT)
  await clock.settle()
  expect(reports).toEqual([])

  result = CONNECTED
  await $.session.state(BUSY)
  await clock.settle()
  expect(reports).toEqual(reported('working'))
})

test('a state sent before the bridge went down is sent again once it is back', async ($, on) => {
  const beneath = world(on)
  let result: McpConnectResult = CONNECTED
  connected(on, undefined, () => result)
  await play($, beneath, [BUSY])

  result = { isConnected: false, reason: 'failed', message: 'the bridge ended' }
  await $.session.state(IDLE)
  await beneath.clock.settle()
  expect(beneath.reports).toEqual(reported('idle', 'working'))

  result = CONNECTED
  await $.session.state(BUSY)
  await beneath.clock.settle()
  expect(beneath.reports).toEqual(reported('idle', 'working', 'working'))
})

test('a headless session reports nothing', async ($, on) => {
  const { clock, reports } = world(on)
  connected(on)
  await $.session.state(BUSY)
  await $.session.start({ ...START_INPUT, surface: null, isInteractive: false })
  await $.session.state(IDLE)
  await clock.settle()

  expect(reports).toEqual([])
})
