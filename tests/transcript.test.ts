import { expect, test } from 'claude-code/testing'
import { CHUNK, entryOf, lineReader, plain } from '../hooks/transcript'

test('text is cleaned of what could reach the terminal as more than text', () => {
  const cases = [
    ['a\u001b[1;31mred\u001b[0m', 'ared'],
    ['\u001b]0;title\u0007x', '\uFFFD]0;title\uFFFDx'],
    ['\u009b31mx', '\uFFFD31mx'],
    ['a\u007fb', 'a\uFFFDb'],
    ['a\u0000b', 'a\uFFFDb'],
    ['a\u202eb', 'a\uFFFDb'],
    ['a\r\nb\rc', 'a\nb\nc'],
    ['a\n[1m]\tb', 'a\n[1m]\tb'],
  ] as const

  expect(cases.map(([input]) => plain(input))).toEqual(cases.map(([, output]) => output))
})

/** A saved line as Claude Code writes one for a message. */
const record = (type: 'user' | 'assistant', content: unknown, more = {}): string =>
  JSON.stringify({ type, message: { role: type, content }, ...more })

const work = (text: string) => ({ kind: 'work', text })

test('a prompt is shown', () => {
  expect(entryOf(record('user', 'Do it'))).toEqual(work('=== Prompt\nDo it\n\n'))
  expect(entryOf(record('user', [{ type: 'text', text: 'Do it' }]))).toEqual(
    work('=== Prompt\nDo it\n\n'),
  )
})

test('what the agent says is shown', () => {
  expect(entryOf(record('assistant', [{ type: 'text', text: 'Done' }]))).toEqual(
    work('=== Claude\nDone\n\n'),
  )
})

test('a tool call is shown with all of its input', () => {
  const input = { command: 'ls\nps', limit: 2, env: { A: 'b' } }
  const call = { type: 'tool_use', id: 'toolu_01abcdef', name: 'Bash', input }

  expect(entryOf(record('assistant', [call]))).toEqual(
    work('=== Bash [abcdef]\ncommand: ls\nps\nlimit: 2\nenv: {\n  "A": "b"\n}\n\n'),
  )
})

test("a result carries its call's mark", () => {
  const result = { type: 'tool_result', tool_use_id: 'toolu_01abcdef', content: 'ok' }

  expect(entryOf(record('user', [result]))).toEqual(work('=== Result [abcdef]\nok\n\n'))
})

test('a failed call is an error', () => {
  const content = [{ type: 'text', text: 'no' }, { type: 'image' }]
  const result = { type: 'tool_result', tool_use_id: 'toolu_01abcdef', content, is_error: true }

  expect(entryOf(record('user', [result]))).toEqual(work('=== Error [abcdef]\nno\n[image]\n\n'))
})

test('a server tool is shown as other tools are', () => {
  const call = { type: 'server_tool_use', id: 'srvtoolu_123456', name: 'advisor', input: {} }
  const result = {
    type: 'advisor_tool_result',
    tool_use_id: 'srvtoolu_123456',
    content: { type: 'advisor_result', text: 'Go on' },
  }

  expect(entryOf(record('assistant', [call, result]))).toEqual(
    work('=== advisor [123456]\n\n\n=== Result [123456]\nGo on\n\n'),
  )
})

test('thinking is left out', () => {
  expect(entryOf(record('assistant', [{ type: 'thinking', thinking: 'hm' }]))).toEqual(work(''))
})

test('an unknown block shows its type', () => {
  expect(entryOf(record('assistant', [{ type: 'new_thing' }]))).toEqual(
    work('=== Claude\n[new_thing]\n\n'),
  )
})

test('the summary of a compacted conversation is no prompt', () => {
  expect(entryOf(record('user', 'So far', { isCompactSummary: true }))).toEqual(
    work('=== Summary\nSo far\n\n'),
  )
})

test('text the engine added is left out', () => {
  expect(entryOf(record('user', 'x', { isMeta: true }))).toEqual({ kind: 'other' })
})

test('a message sent to the agent later on is shown', () => {
  const from = (kind: string) => record('user', 'Fix it', { isMeta: true, origin: { kind } })

  expect(['coordinator', 'human', 'peer'].map(from).map(entryOf)).toEqual([
    work('=== Message\nFix it\n\n'),
    work('=== Message\nFix it\n\n'),
    work('=== Message\nFix it\n\n'),
  ])
  expect(entryOf(from('task-notification'))).toEqual({ kind: 'other' })
})

test('a message that waited for the agent is shown', () => {
  const queued = (kind: string) => {
    const attachment = { type: 'queued_command', prompt: 'Fix it', isMeta: true, origin: { kind } }

    return JSON.stringify({ type: 'attachment', attachment })
  }

  expect(['coordinator', 'human', 'peer'].map(queued).map(entryOf)).toEqual([
    work('=== Message\nFix it\n\n'),
    work('=== Message\nFix it\n\n'),
    work('=== Message\nFix it\n\n'),
  ])
  expect(['task-notification', 'unclassified'].map(queued).map(entryOf)).toEqual([
    { kind: 'other' },
    { kind: 'other' },
  ])
})

test("the engine's own records are left out", () => {
  const attachment = { type: 'hook_additional_context', content: ['x'] }

  expect(entryOf('{"type":"attachment"}')).toEqual({ kind: 'other' })
  expect(entryOf(JSON.stringify({ type: 'attachment', attachment }))).toEqual({ kind: 'other' })
})

test('a line that is no JSON or holds no message is unreadable', () => {
  const lines = ['{"type":"us', '{"type":"user"}', record('user', 7)]

  expect(lines.map(entryOf)).toEqual(lines.map(() => ({ kind: 'unreadable' })))
})

/** A file whose reads end at each of `ends` in turn, then at its end. */
const cutAt = (bytes: Uint8Array, ends: readonly number[]) => async (offset: number) =>
  Promise.resolve(bytes.slice(offset, ends.find(end => end > offset) ?? bytes.length))

test('a line and a character cut by a read come out whole', async () => {
  const bytes = new TextEncoder().encode('one\ncafé au lait\nthree\n')
  // `é` is the bytes 7 and 8, and the line `three` starts at 18.
  const next = lineReader(cutAt(bytes, [8, 12, 20]))
  const reads = [await next(), await next(), await next(), await next()]

  expect(reads.map(({ lines }) => lines)).toEqual([['one'], [], ['café au lait'], ['three']])
})

test('a line without its end waits', async () => {
  let text = 'one\ntw'
  const next = lineReader(async offset =>
    Promise.resolve(new TextEncoder().encode(text.slice(offset))),
  )

  expect(await next()).toEqual({ lines: ['one'], isAtEnd: true })
  text += 'o\n'
  expect(await next()).toEqual({ lines: ['two'], isAtEnd: true })
  expect(await next()).toEqual({ lines: [], isAtEnd: true })
})

test('a full read is not the end', async () => {
  const bytes = new Uint8Array(CHUNK).fill(0x61)
  bytes[CHUNK - 1] = 0x0a
  const next = lineReader(cutAt(bytes, []))
  const first = await next()

  expect(first.isAtEnd).toBe(false)
  expect(first.lines.map(line => line.length)).toEqual([CHUNK - 1])
  expect(await next()).toEqual({ lines: [], isAtEnd: true })
})
