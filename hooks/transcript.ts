import { isRecord, parsed } from './result'

/**
 * `text` without what a terminal would take for more than text: colours are
 * left out, and any other control character but a line break or a tab, and any
 * bidirectional control, shows as U+FFFD.
 */
export const plain = (text: string): string =>
  text
    .replace(/\r\n?/g, '\n')
    .replace(/[^\P{Cc}\s]\[[\d;:]*m/gu, '')
    .replace(/[^\P{Cc}\n\t]|\p{Bidi_Control}/gu, '\uFFFD')

/** What one line of an agent's saved transcript holds. */
export type Entry =
  | { readonly kind: 'work'; readonly text: string }
  /** A record that is not the agent's work. */
  | { readonly kind: 'other' }
  | { readonly kind: 'unreadable' }

const OTHER: Entry = { kind: 'other' }
const UNREADABLE: Entry = { kind: 'unreadable' }

const section = (heading: string, body: string): string => `=== ${heading}\n${body}\n\n`

/** Joins a call to its result: the last six characters of the call's id. */
const markOf = (id: unknown): string => `[${typeof id === 'string' ? id.slice(-6) : '?'}]`

const typeOf = (block: unknown): string =>
  isRecord(block) && typeof block['type'] === 'string' ? block['type'] : 'unknown'

/** A block's text, or its type in brackets where it has none, as an image. */
const bodyOf = (block: unknown): string =>
  isRecord(block) && typeof block['text'] === 'string' ? block['text'] : `[${typeOf(block)}]`

const outputOf = (content: unknown): string =>
  typeof content === 'string'
    ? content
    : (Array.isArray(content) ? content : content === undefined ? [] : [content])
        .map(bodyOf)
        .join('\n')

const valueOf = (value: unknown): string =>
  typeof value === 'string' ? value : JSON.stringify(value, null, 2)

const inputOf = (input: unknown): string =>
  isRecord(input)
    ? Object.entries(input)
        .map(([key, value]) => `${key}: ${valueOf(value)}`)
        .join('\n')
    : valueOf(input ?? '')

/**
 * One block under its heading. Kinds go by how their type ends, since a server's
 * tools have variants of their own, such as `server_tool_use`.
 */
const blockText = (speaker: string, block: unknown): string => {
  const type = typeOf(block)
  if (!isRecord(block)) return section(speaker, bodyOf(block))
  if (type.endsWith('thinking')) return ''
  if (type.endsWith('tool_use')) {
    const name = typeof block['name'] === 'string' ? block['name'] : type

    return section(`${name} ${markOf(block['id'])}`, inputOf(block['input']))
  }
  if (type.endsWith('tool_result')) {
    const heading = block['is_error'] === true ? 'Error' : 'Result'

    return section(`${heading} ${markOf(block['tool_use_id'])}`, outputOf(block['content']))
  }

  return section(speaker, bodyOf(block))
}

const contentEntry = (speaker: string, content: unknown): Entry => {
  if (typeof content === 'string') return { kind: 'work', text: section(speaker, content) }

  return Array.isArray(content)
    ? { kind: 'work', text: content.map(block => blockText(speaker, block)).join('') }
    : UNREADABLE
}

/**
 * Whether the main conversation, the person or another agent wrote it. Claude
 * Code marks such a message `isMeta`, as it does the text it adds by itself.
 */
const isMessage = ({ origin }: Readonly<Record<string, unknown>>): boolean =>
  isRecord(origin) &&
  (origin['kind'] === 'coordinator' || origin['kind'] === 'human' || origin['kind'] === 'peer')

/** Some messages to the agent are saved only as an attachment, not as a `user` record. */
const attachmentEntry = (attachment: unknown): Entry =>
  isRecord(attachment) && attachment['type'] === 'queued_command' && isMessage(attachment)
    ? contentEntry('Message', attachment['prompt'])
    : OTHER

/**
 * What a saved line shows: the prompt and later messages to the agent, what it
 * says, its tool calls and their results, in full. The text is as it was saved:
 * pass it through `plain` before it is shown.
 */
export const entryOf = (line: string): Entry => {
  const record = parsed(line)
  if (!isRecord(record)) return UNREADABLE
  const { type, message, isMeta, isCompactSummary } = record
  if (type === 'attachment') return attachmentEntry(record['attachment'])
  if (type !== 'user' && type !== 'assistant') return OTHER
  const content = isRecord(message) ? message['content'] : undefined
  if (isMeta === true) return isMessage(record) ? contentEntry('Message', content) : OTHER
  const speaker = type === 'assistant' ? 'Claude' : isCompactSummary === true ? 'Summary' : 'Prompt'

  return contentEntry(speaker, content)
}

/** Reads a file from `offset` on, at most `CHUNK` bytes. */
export type ReadBytes = (offset: number) => Promise<Uint8Array>

/** The most bytes that one read of a transcript asks for. */
export const CHUNK = 1024 * 1024

const LINE_END = 0x0a

const joined = (first: Uint8Array, second: Uint8Array): Uint8Array => {
  const bytes = new Uint8Array(first.length + second.length)
  bytes.set(first)
  bytes.set(second, first.length)

  return bytes
}

/**
 * Reads a growing file. Each call makes one read and gives the lines completed
 * since the last, and whether the file had no more. What follows the last line
 * end is kept as bytes, so neither a line nor a character is cut. After a read
 * that rejects, the next call tries the same place again.
 */
export const lineReader = (
  read: ReadBytes,
): (() => Promise<{ readonly lines: readonly string[]; readonly isAtEnd: boolean }>) => {
  let offset = 0
  let rest: Uint8Array = new Uint8Array()

  return async () => {
    const piece = await read(offset)
    offset += piece.length
    const bytes = joined(rest, piece)
    const end = bytes.lastIndexOf(LINE_END) + 1
    rest = bytes.slice(end)
    const lines = new TextDecoder().decode(bytes.slice(0, end)).split('\n').slice(0, -1)

    return { lines, isAtEnd: piece.length < CHUNK }
  }
}
