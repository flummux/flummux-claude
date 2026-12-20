import type { EngineInterface, On, Register } from 'claude-code'
import { START, attentionFor, type Attention } from './attention'
import { SERVER, bridgeNotice } from './bridge'
import { PULSE_SECONDS, highlightNotice } from './highlight'
import { failureNotice, firstSight, type Filter } from './notice'

const toast =
  ($: EngineInterface) =>
  (text: string | undefined): void => {
    if (text !== undefined) $.ui.toast(text)
  }

const highlight = async ($: EngineInterface, attention: Attention): Promise<string | undefined> => {
  const bridge = await $.mcp.connect(SERVER)

  return bridge.isConnected
    ? highlightNotice(
        await $.mcp.call(bridge.server, 'highlight-pane', { duration: PULSE_SECONDS[attention] }),
      )
    : undefined
}

const highlightOnAttention = (on: On, fresh: Filter): void => {
  let previous = START

  on('session.state', async ($, e, next) => {
    const attention = attentionFor(previous, e)
    previous = e
    if (attention !== undefined) {
      void highlight($, attention)
        .catch(failureNotice('highlight this pane in flummux'))
        .then(fresh)
        .then(toast($))
    }

    return next(e)
  })
}

/**
 * Registers the mod's hooks. The `flummux mcp` server itself comes from
 * `mcp/servers.json`. At session start the mod checks that it connected and
 * tells the person in a toast when it did not, without holding up the start.
 * In an interactive session it then asks flummux to highlight Claude's own
 * pane whenever a turn ends or a prompt waits on the person.
 */
export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    const fresh = firstSight()
    void $.mcp
      .connect(SERVER)
      .then(bridgeNotice, failureNotice('check the flummux MCP server'))
      .then(fresh)
      .then(toast($))
    if (e.isInteractive) highlightOnAttention(on, fresh)

    return started
  })
}
