import type { On } from 'claude-code'

/** What a test raises `session.start` with: a person at a terminal. */
export const START_INPUT = { cwd: '/', surface: 'terminal', isInteractive: true } as const

/** Answers for a connected bridge and a session beneath the mod. */
export const connected = (on: On, start: (cwd: string) => string = cwd => cwd): void => {
  on('mcp.connect', () => ({ value: { isConnected: true, server: 'plugin:flummux:flummux' } }))
  on('session.start', (_, e) => ({ cwd: start(e.cwd) }))
  on('session.state', (_, e) => ({ status: e.status }))
}

/** What flummux replies, word for word, when it shows no box because Claude's pane is visible. */
export const PANE_VISIBLE = JSON.stringify({
  result: 'unanswered',
  reason: 'pane-visible',
  message: 'The person can see your pane: ask the question there, in your own session.',
})
