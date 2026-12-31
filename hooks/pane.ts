import type { EngineInterface } from 'claude-code'
import type { Call } from './box'
import { SERVER } from './bridge'

/**
 * The way to call flummux's tools for the pane Claude runs in, or why there is
 * none: a headless session, no flummux pane, or a bridge that is not connected.
 */
export async function reachPane(
  $: EngineInterface,
  isInteractive: Promise<boolean>,
): Promise<{ readonly call: Call } | { readonly reason: string }> {
  if (!(await isInteractive)) return { reason: 'this session is not interactive' }
  if ((await $.env.get('FLUMMUX_PANE')) === undefined) {
    return { reason: 'Claude Code does not run in a flummux pane' }
  }
  const bridge = await $.mcp.connect(SERVER)

  return bridge.isConnected
    ? { call: async (tool, args) => $.mcp.call(bridge.server, tool, args) }
    : { reason: bridge.message }
}

/** As `reachPane`, for a caller that does not tell the person why: the call, or `undefined`. */
export async function paneCall(
  $: EngineInterface,
  isInteractive: Promise<boolean>,
): Promise<Call | undefined> {
  const reached = await reachPane($, isInteractive)

  return 'call' in reached ? reached.call : undefined
}
