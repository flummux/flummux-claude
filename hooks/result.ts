import type { McpToolResult } from 'claude-code'

/** The text of every block in a tool result that has some, joined with spaces. */
export const textOf = (result: McpToolResult): string =>
  result.content
    .map(block => block.text)
    .filter(text => text !== undefined)
    .join(' ')
