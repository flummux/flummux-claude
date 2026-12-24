import type { McpConnectResult, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { bridgeNotices } from '../hooks/bridge'

const FAILED: McpConnectResult = {
  isConnected: false,
  reason: 'failed',
  message:
    'The MCP server "plugin:flummux:flummux" did not connect: Executable not found in $PATH: "stdio".',
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

/** The first `count` toasts, in order. */
const toasts = async (on: On, count: number): Promise<readonly string[]> =>
  new Promise(resolve => {
    const texts: string[] = []
    on('ui.toast', (_, e) => {
      texts.push(e.text)
      if (texts.length === count) resolve(texts)
      return { value: undefined }
    })
    on('session.start', (_, e) => ({ cwd: e.cwd }))
  })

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
  const toasted = toasts(on, 2)
  on('mcp.connect', () => ({ value: FAILED }))

  await $.session.start(START)

  expect(await toasted).toEqual([
    `flummux tools are unavailable: ${FAILED.message}`,
    'If Claude Code cannot find flummux on its PATH, set "flummux binary" in /config, then run /reload-plugins.',
  ])
})

test('a check that fails is reported and does not fail the start', async ($, on) => {
  const toasted = toasts(on, 1)
  on('mcp.connect', () => {
    throw new Error('engine went away')
  })

  expect(await $.session.start(START)).toEqual({ cwd: '/' })
  expect((await toasted)[0]).toMatch(/^could not check the flummux MCP server: /)
})
