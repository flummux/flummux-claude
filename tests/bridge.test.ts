import type { McpConnectResult, On } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { bridgeNotice } from '../hooks/bridge'

const FAILED: McpConnectResult = {
  isConnected: false,
  reason: 'failed',
  message: 'flummux: command not found',
}

const START = { cwd: '/', surface: 'terminal', isInteractive: true } as const

const firstToast = async (on: On): Promise<string> =>
  new Promise(resolve => {
    on('ui.toast', (_, e) => {
      resolve(e.text)
      return { value: undefined }
    })
    on('session.start', (_, e) => ({ cwd: e.cwd }))
  })

test('a connected bridge needs no notice', () => {
  expect(bridgeNotice({ isConnected: true, server: 'plugin:flummux:flummux' })).toBe(undefined)
})

test('a bridge the person turned off needs no notice', () => {
  expect(bridgeNotice({ ...FAILED, reason: 'disabled', message: 'turned off' })).toBe(undefined)
})

test('a bridge that failed to connect is reported with the reason', async ($, on) => {
  const toasted = firstToast(on)
  on('mcp.connect', () => ({ value: FAILED }))

  await $.session.start(START)

  expect(await toasted).toBe('flummux tools are unavailable: flummux: command not found')
})

test('a check that fails is reported and does not fail the start', async ($, on) => {
  const toasted = firstToast(on)
  on('mcp.connect', () => {
    throw new Error('engine went away')
  })

  expect(await $.session.start(START)).toEqual({ cwd: '/' })
  expect(await toasted).toMatch(/^could not check the flummux MCP server: /)
})
