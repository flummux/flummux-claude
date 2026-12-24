import type { McpConnectResult } from 'claude-code'

/** The key of the `flummux mcp` server in `mcp/servers.json`. */
export const SERVER = 'flummux'

const OPTION_NOTICE =
  'If Claude Code cannot find flummux on its PATH, set "flummux binary" in /config, then run /reload-plugins.'

/**
 * What to tell the person about how the `flummux mcp` bridge connected, one
 * toast each: nothing when it did, or when the person turned it off themselves
 * in `/mcp`, and otherwise the reason. When the bridge failed to start, the
 * option that names the binary follows as a notice of its own: Claude Code
 * cuts a toast after three lines, and the reason fills them.
 */
export const bridgeNotices = (result: McpConnectResult): readonly string[] => {
  if (result.isConnected || result.reason === 'disabled') return []
  const reason = `flummux tools are unavailable: ${result.message}`

  return result.reason === 'failed' ? [reason, OPTION_NOTICE] : [reason]
}
