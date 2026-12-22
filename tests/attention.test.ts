import type { McpToolResult, On, SessionState } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import { START, attentionFollower, attentionFor } from '../hooks/attention'
import { highlightNotice } from '../hooks/highlight'
import { firstSight } from '../hooks/notice'

const BUSY: SessionState = { status: 'busy' }
const IDLE: SessionState = { status: 'idle' }
const PERMISSION: SessionState = { status: 'waiting', waitingFor: 'permission prompt' }

const refusal = (text: string): McpToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
})

const DENIED = refusal(
  'pane.highlight denied: agents may not highlight a pane they did not create unless allowed in [agents] allow',
)

test('a turn that ends calls for attention', () => {
  expect(attentionFor(BUSY, IDLE)).toBe('finished')
})

test('a prompt that waits on the person calls for attention', () => {
  expect(attentionFor(BUSY, PERMISSION)).toBe('waiting')
  expect(attentionFor(START, { status: 'waiting', waitingFor: 'input needed' })).toBe('waiting')
})

test('a dialog the person opened, a start and a repeat call for none', () => {
  expect(attentionFor(START, { status: 'waiting', waitingFor: 'dialog open' })).toBe(undefined)
  expect(attentionFor({ status: 'waiting', waitingFor: 'dialog open' }, IDLE)).toBe(undefined)
  expect(attentionFor(START, BUSY)).toBe(undefined)
  expect(attentionFor(PERMISSION, PERMISSION)).toBe(undefined)
})

test('a highlight that pulsed, hit the rate limit or has no pane needs no word', () => {
  expect(highlightNotice({ content: [], isError: false })).toBe(undefined)
  expect(
    highlightNotice(
      refusal('pane.highlight denied: agents may highlight at most 5 panes a minute'),
    ),
  ).toBe(undefined)
  expect(highlightNotice(refusal('no target pane: this agent was not started inside a pane'))).toBe(
    undefined,
  )
})

test('a highlight the policy refused is told with flummux’s reason', () => {
  expect(highlightNotice(DENIED)).toBe(
    `flummux did not highlight this pane: ${DENIED.content[0]?.text ?? ''}`,
  )
})

const connected = (on: On, start: (cwd: string) => string = cwd => cwd): void => {
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:flummux:flummux' } }))
  on('session.start', (_, e) => ({ cwd: start(e.cwd) }))
  on('session.state', (_, e) => ({ status: e.status }))
}

const START_INPUT = { cwd: '/', surface: 'terminal', isInteractive: true } as const

test('a turn that ends asks flummux to pulse Claude’s pane', async ($, on) => {
  connected(on)
  const asked = new Promise<unknown>(resolve => {
    on('mcp.call', (_, e) => {
      resolve(e)
      return { value: { content: [], isError: false } }
    })
  })

  await $.session.start(START_INPUT)
  await $.session.state(BUSY)
  await $.session.state(IDLE)

  expect(await asked).toEqual({
    server: 'plugin:flummux:flummux',
    tool: 'highlight-pane',
    args: { duration: 3 },
  })
})

test('a highlight the policy refused is toasted', async ($, on) => {
  connected(on)
  on('mcp.call', () => ({ value: DENIED }))
  const toasted = new Promise<string>(resolve => {
    on('ui.toast', (_, e) => {
      resolve(e.text)
      return { value: undefined }
    })
  })

  await $.session.start(START_INPUT)
  await $.session.state(PERMISSION)

  expect(await toasted).toMatch(/^flummux did not highlight this pane: pane.highlight denied/)
})

/** Raises what `raise` does and answers the pulses it asked flummux for, in order. */
const pulsesOf = async (
  on: On,
  raise: () => Promise<unknown>,
  start?: (cwd: string) => string,
): Promise<unknown[]> => {
  const asked: unknown[] = []
  const clock = mock.clock(on)
  connected(on, start)
  on('mcp.call', (_, e) => {
    asked.push(e.args)
    return { value: { content: [], isError: false } }
  })
  await raise()
  await clock.settle()

  return asked
}

test('a state heard before the session start counts', async ($, on) => {
  const asked = await pulsesOf(on, async () => {
    await $.session.state(BUSY)
    await $.session.start(START_INPUT)
    await $.session.state(IDLE)
  })

  expect(asked).toEqual([{ duration: 3 }])
})

test('a prompt that waits before the session start is highlighted once it starts', async ($, on) => {
  const asked = await pulsesOf(on, async () => {
    expect(await $.session.state(PERMISSION)).toEqual({ status: 'waiting' })
    await $.session.start(START_INPUT)
  })

  expect(asked).toEqual([{ duration: 10 }])
})

test('states that arrive close together are each compared with the one before', async ($, on) => {
  const asked = await pulsesOf(on, async () => {
    await $.session.start(START_INPUT)
    await Promise.all([BUSY, IDLE, BUSY, PERMISSION].map(async state => $.session.state(state)))
  })

  expect(asked).toEqual([{ duration: 3 }, { duration: 10 }])
})

test('a headless session raises no highlight', async ($, on) => {
  const asked = await pulsesOf(on, async () => {
    await $.session.state(PERMISSION)
    await $.session.start({ ...START_INPUT, surface: null, isInteractive: false })
    await $.session.state(BUSY)
    await $.session.state(IDLE)
    await $.session.state(PERMISSION)
  })

  expect(asked).toEqual([])
})

/** Raises two turns that end, and answers what was toasted, in order. */
const toastsOfTwoTurns = async ($: Engine, on: On): Promise<string[]> => {
  const toasts: string[] = []
  const clock = mock.clock(on)
  connected(on)
  on('ui.toast', (_, e) => {
    toasts.push(e.text)
    return { value: undefined }
  })
  await $.session.start(START_INPUT)
  for (const state of [BUSY, IDLE, BUSY, IDLE]) {
    expect(await $.session.state(state)).toEqual({ status: state.status })
    await clock.settle()
  }

  return toasts
}

test('a refusal that repeats at every turn is toasted once', async ($, on) => {
  on('mcp.call', () => ({ value: DENIED }))

  expect(await toastsOfTwoTurns($, on)).toEqual([highlightNotice(DENIED)])
})

test('a highlight call that is denied is toasted once and breaks nothing', async ($, on) => {
  on('mcp.call', () => ({ deny: 'not here' }))

  const toasts = await toastsOfTwoTurns($, on)

  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/^could not highlight this pane in flummux: .*not here/)
})

test('a session start that fails beneath the mod leaves highlights on', async ($, on) => {
  const asked = await pulsesOf(
    on,
    async () => {
      await $.session.start(START_INPUT).catch(() => undefined)
      await $.session.state(BUSY)
      await $.session.state(IDLE)
    },
    () => {
      throw new Error('start failed')
    },
  )

  expect(asked).toEqual([{ duration: 3 }])
})

test('a follower compares each state with the one it heard before', () => {
  const follow = attentionFollower()

  expect([BUSY, IDLE, IDLE, PERMISSION, PERMISSION, BUSY, IDLE].map(follow)).toEqual([
    undefined,
    'finished',
    undefined,
    'waiting',
    undefined,
    undefined,
    'finished',
  ])
})

test('followers do not share what they heard', () => {
  attentionFollower()(BUSY)

  expect(attentionFollower()(IDLE)).toBe(undefined)
})

test('a notice is passed once, however often it repeats', () => {
  const fresh = firstSight()

  expect([fresh('a'), fresh(undefined), fresh('a'), fresh('b')]).toEqual([
    'a',
    undefined,
    undefined,
    'b',
  ])
})
