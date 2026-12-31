import type { McpConnectResult, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { bridgeNotices } from '../hooks/bridge'
import { commands } from './support'

const FAILED: McpConnectResult = {
  isConnected: false,
  reason: 'failed',
  message:
    'The MCP server "plugin:flummux:flummux" did not connect: Executable not found in $PATH: "stdio".',
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

/** A session beneath the mod: its clock, and the toasts raised so far, in order. */
const session = (on: On) => {
  const clock = mock.clock(on)
  const toasts: string[] = []
  commands(on)
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  return { clock, toasts }
}

test('a connected bridge needs no notice', () => {
  expect(bridgeNotices({ isConnected: true, server: 'plugin:flummux:flummux' })).toEqual([])
})

test('a bridge the person turned off needs no notice', () => {
  expect(bridgeNotices({ ...FAILED, reason: 'disabled', message: 'turned off' })).toEqual([])
})

test('a bridge refused for another reason is told without the option', () => {
  const reasons = ['unlisted', 'unapproved', 'policy', 'auth'] as const

  expect(
    reasons.map(reason => bridgeNotices({ ...FAILED, reason, message: `refused: ${reason}` })),
  ).toEqual(reasons.map(reason => [`flummux tools are unavailable: refused: ${reason}`]))
})

test('a bridge that failed to start is told with the reason, then the option', async ($, on) => {
  const { clock, toasts } = session(on)
  on('mcp.connect', () => ({ value: FAILED }))
  const reason = `flummux tools are unavailable: ${FAILED.message}`

  await $.session.start(START)
  await clock.settle()
  expect(toasts).toEqual([reason])

  await clock.advance(3999)
  expect(toasts).toEqual([reason])

  await clock.advance(1)
  expect(toasts).toEqual([
    reason,
    'If Claude Code cannot find flummux on its PATH, set "flummux binary" in /config, then run /reload-plugins.',
  ])
})

test('a check that fails is reported and does not fail the start', async ($, on) => {
  const { clock, toasts } = session(on)
  on('mcp.connect', () => {
    throw new Error('engine went away')
  })

  expect(await $.session.start(START)).toEqual({ cwd: '/' })
  await clock.settle()
  expect(toasts).toHaveLength(1)
  expect(toasts[0]).toMatch(/^could not check the flummux MCP server: /)
})
