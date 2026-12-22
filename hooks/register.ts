import type { EngineInterface, Register } from 'claude-code'
import { attentionFollower, type Attention } from './attention'
import { SERVER, bridgeNotice } from './bridge'
import { PULSE_SECONDS, highlightNotice } from './highlight'
import { failureNotice, firstSight } from './notice'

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

type Once<T> = {
  readonly value: Promise<T>
  readonly settle: (value: T) => void
}

/** A value that is told once, later: the first `settle` decides it. */
const once = <T>(): Once<T> => {
  let settle: (value: T) => void = () => undefined
  const value = new Promise<T>(resolve => {
    settle = resolve
  })

  return { value, settle }
}

/**
 * Registers the mod's hooks. The `flummux mcp` server itself comes from
 * `mcp/servers.json`. At session start the mod checks that it connected and
 * tells the person in a toast when it did not, without holding up the start.
 * It follows what the session is doing and, in an interactive session, asks
 * flummux to highlight Claude's own pane whenever a turn ends or a prompt
 * waits on the person.
 */
export const register: Register = on => {
  const fresh = firstSight()
  const follow = attentionFollower()
  // Only `session.start` says whether a person is at the prompt, and a state
  // can be heard before it: the highlight waits for the answer, not the event.
  const interactive = once<boolean>()

  on('session.start', async ($, e, next) => {
    interactive.settle(e.isInteractive)
    const started = await next(e)
    void $.mcp
      .connect(SERVER)
      .then(bridgeNotice, failureNotice('check the flummux MCP server'))
      .then(fresh)
      .then(toast($))

    return started
  })

  on('session.state', async ($, e, next) => {
    const attention = follow(e)
    if (attention !== undefined) {
      void interactive.value
        .then(async isInteractive => (isInteractive ? highlight($, attention) : undefined))
        .catch(failureNotice('highlight this pane in flummux'))
        .then(fresh)
        .then(toast($))
    }

    return next(e)
  })
}
