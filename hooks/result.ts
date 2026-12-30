import type { McpToolResult } from 'claude-code'

/** The text of every block in a tool result that has some, joined with spaces. */
export const textOf = (result: McpToolResult): string =>
  result.content
    .map(block => block.text)
    .filter(text => text !== undefined)
    .join(' ')

/** Whether `value` is an object whose fields can be looked at. */
export const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** The value that `text` is JSON for, or `undefined` when it is no JSON. */
export const parsed = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

/** The JSON in the last text block, where the engine puts a structured result. */
export const jsonOf = (result: McpToolResult): unknown =>
  parsed(result.content.findLast(block => block.text !== undefined)?.text ?? '')
