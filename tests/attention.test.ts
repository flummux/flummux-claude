import type { McpToolResult, On, SessionState } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { START, attentionFor } from '../hooks/attention'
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

const connected = (on: On): void => {
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:flummux:flummux' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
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
    args: { duration: 3000 },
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

test('a notice is passed once, however often it repeats', () => {
  const fresh = firstSight()

  expect([fresh('a'), fresh(undefined), fresh('a'), fresh('b')]).toEqual([
    'a',
    undefined,
    undefined,
    'b',
  ])
})
