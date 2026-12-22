import type { McpConnectResult } from 'claude-code'

/** The key of the `flummux mcp` server in `mcp/servers.json`. */
export const SERVER = 'flummux'

/**
 * What to tell the person about how the `flummux mcp` bridge connected, or
 * `undefined` when there is nothing to tell: it connected, or the person
 * turned it off themselves in `/mcp`.
 */
export const bridgeNotice = (result: McpConnectResult): string | undefined =>
  result.isConnected || result.reason === 'disabled'
    ? undefined
    : `flummux tools are unavailable: ${result.message}`
