import type { McpConnectResult, On } from 'claude-code'

/** What a test raises `session.start` with: a person at a terminal. */
export const START_INPUT = { cwd: '/', surface: 'terminal', isInteractive: true } as const

/** What connecting to a bridge that runs gives. */
export const CONNECTED: McpConnectResult = { isConnected: true, server: 'plugin:flummux:flummux' }

/** Lets the mod add its slash command. */
export const commands = (on: On): void => {
  on('command.register', (_, e) => ({ value: { command: e.name } }))
}

/** Answers for a session beneath the mod, with a connected bridge unless `connect` says otherwise. */
export const connected = (
  on: On,
  start: (cwd: string) => string = cwd => cwd,
  connect: () => McpConnectResult | Promise<McpConnectResult> = () => CONNECTED,
): void => {
  commands(on)
  on('mcp.connect', async () => ({ value: await connect() }))
  on('session.start', (_, e) => ({ cwd: start(e.cwd) }))
  on('session.state', (_, e) => ({ status: e.status }))
}

/** What flummux replies, word for word, when it shows no box because Claude's pane is visible. */
export const PANE_VISIBLE = JSON.stringify({
  result: 'unanswered',
  reason: 'pane-visible',
  message: 'The person can see your pane: ask the question there, in your own session.',
})
