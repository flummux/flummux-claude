import type { Register } from 'claude-code'
import { SERVER, bridgeNotice, checkFailedNotice } from './bridge'

/**
 * Registers the mod's hooks. The `flummux mcp` server itself comes from
 * `mcp/servers.json`; at session start the mod checks that it connected and tells
 * the person in a toast when it did not, without holding up the start.
 */
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const toast = (text: string | undefined): void => {
      if (text !== undefined) $.ui.toast(text)
    }
    void $.mcp.connect(SERVER).then(bridgeNotice, checkFailedNotice).then(toast)

    return started
  })
}
