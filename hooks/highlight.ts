import type { McpToolResult } from 'claude-code'
import type { Attention } from './attention'

/**
 * How long, in seconds, flummux pulses the pane for each reason. The MCP tool
 * takes seconds, from 0.1 to 10, where the command line takes milliseconds.
 */
export const PULSE_SECONDS: Readonly<Record<Attention, number>> = {
  finished: 3,
  waiting: 10,
}

/**
 * Refusals that need no word to the person: flummux's limit of highlights a
 * minute, and a session that does not run inside a flummux pane.
 */
const QUIET = ['highlight at most', 'no target pane']

const textOf = (result: McpToolResult): string =>
  result.content
    .map(block => block.text)
    .filter(text => text !== undefined)
    .join(' ')

/**
 * What a `highlight-pane` result tells the person, or `undefined` when it
 * needs no word: it pulsed the pane, or it was refused for a reason that
 * says nothing about their setup.
 */
export const highlightNotice = (result: McpToolResult): string | undefined => {
  const text = textOf(result)

  return !result.isError || QUIET.some(quiet => text.includes(quiet))
    ? undefined
    : `flummux did not highlight this pane: ${text}`
}
