import type { McpToolResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { askInBox } from '../hooks/box'
import { promptsFor } from '../hooks/question'

const question = (text: string) => ({
  question: text,
  header: '',
  multiSelect: false,
  options: [
    { label: 'A', description: '' },
    { label: 'B', description: '' },
  ],
})

const PROMPTS = promptsFor('t', [question('First?'), question('Second?')]) ?? []

const result = (text: string, isError = false): McpToolResult => ({
  content: [{ type: 'text', text }],
  isError,
})

const answer = (index: number) =>
  result(JSON.stringify({ result: 'answered', chosen: [index], text: null }))

const DISMISSED = result(JSON.stringify({ result: 'unanswered', reason: 'dismissed' }))

type Reply = () => Promise<McpToolResult>

const replies =
  (value: McpToolResult): Reply =>
  async () =>
    Promise.resolve(value)

/** A `call` that records what it is asked and answers each `prompt-user` in turn. */
const flummux = (...prompts: readonly Reply[]) => {
  const calls: (readonly [string, unknown])[] = []
  const queue = [...prompts]
  const call = async (tool: string, args: Record<string, unknown>) => {
    calls.push([tool, args['id']])
    const reply = tool === 'prompt-user' ? queue.shift() : undefined

    return reply === undefined ? Promise.resolve(result('{}')) : reply()
  }

  return { calls, call }
}

/** A prompt left open until the test answers or fails it. */
const held = () => {
  let answerWith: (value: McpToolResult) => void = () => undefined
  let failWith: (error: Error) => void = () => undefined
  const pending = new Promise<McpToolResult>((resolve, reject) => {
    answerWith = resolve
    failWith = reject
  })

  return { reply: async () => pending, answerWith, failWith }
}

const open = () => new AbortController().signal

test('prompts are asked in turn and answered by question', async () => {
  const { calls, call } = flummux(replies(answer(0)), replies(answer(1)))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({
    answers: { 'First?': 'A', 'Second?': 'B' },
  })
  expect(calls).toEqual([
    ['prompt-user', 't:0'],
    ['prompt-user', 't:1'],
  ])
})

test('answers are keyed by the question as Claude wrote it', async () => {
  const prompts = promptsFor('t', [question('One\r\ntwo')]) ?? []
  const { call } = flummux(replies(answer(0)))
  expect(await askInBox(call, prompts, open())).toStrictEqual({ answers: { 'One\r\ntwo': 'A' } })
})

test('no prompts give no answers', async () => {
  const { calls, call } = flummux()
  expect(await askInBox(call, [], open())).toStrictEqual({})
  expect(calls).toEqual([])
})

test('a dismissed prompt ends the box', async () => {
  const { calls, call } = flummux(replies(DISMISSED))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
  expect(calls).toEqual([['prompt-user', 't:0']])
})

test('a dismissal on a later prompt gives no answers', async () => {
  const { call } = flummux(replies(answer(0)), replies(DISMISSED))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
})

test('a refusal is passed on', async () => {
  const { calls, call } = flummux(replies(result('client.prompt denied: no', true)))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({
    notice: "flummux did not show Claude's question: client.prompt denied: no",
  })
  expect(calls).toEqual([['prompt-user', 't:0']])
})

/** A box closed while its first prompt was still open. */
const closedWhileOpen = () => {
  const first = held()
  const { calls, call } = flummux(first.reply)
  const closing = new AbortController()
  const box = askInBox(call, PROMPTS, closing.signal)
  closing.abort()

  return { first, calls, box }
}

const WITHDRAWN_ONCE = [
  ['prompt-user', 't:0'],
  ['withdraw-prompt', 't:0'],
]

test('closing withdraws the open prompt and asks no more', async () => {
  const { first, calls, box } = closedWhileOpen()
  expect(calls).toEqual(WITHDRAWN_ONCE)
  first.answerWith(answer(0))
  expect(await box).toStrictEqual({})
  expect(calls).toHaveLength(2)
})

test('closing on a later prompt withdraws that one', async () => {
  const closing = new AbortController()
  const { calls, call } = flummux(replies(answer(0)), async () => {
    closing.abort()

    return Promise.resolve(answer(1))
  })
  expect(await askInBox(call, PROMPTS, closing.signal)).toStrictEqual({})
  expect(calls).toEqual([
    ['prompt-user', 't:0'],
    ['prompt-user', 't:1'],
    ['withdraw-prompt', 't:1'],
  ])
})

test('a box closed before it opens asks nothing', async () => {
  const { calls, call } = flummux()
  expect(await askInBox(call, PROMPTS, AbortSignal.abort())).toStrictEqual({})
  expect(calls).toEqual([])
})

test('closing after the last answer withdraws nothing', async () => {
  const { calls, call } = flummux(replies(answer(0)), replies(answer(1)))
  const closing = new AbortController()
  await askInBox(call, PROMPTS, closing.signal)
  closing.abort()
  expect(calls.map(([tool]) => tool)).toEqual(['prompt-user', 'prompt-user'])
})

test('a call that fails is withdrawn', async () => {
  const { calls, call } = flummux(async () => Promise.reject(new Error('timed out')))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
  expect(calls).toEqual([
    ['prompt-user', 't:0'],
    ['withdraw-prompt', 't:0'],
  ])
})

test('a call that fails after closing is withdrawn once', async () => {
  const { first, calls, box } = closedWhileOpen()
  first.failWith(new Error('cancelled'))
  expect(await box).toStrictEqual({})
  expect(calls).toEqual(WITHDRAWN_ONCE)
})

test('a withdrawal that fails is ignored', async () => {
  const call = async () => Promise.reject(new Error('gone'))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
})

test('a call that throws at once neither rejects the box nor leaves a listener', async () => {
  const calls: string[] = []
  const call = (tool: string): never => {
    calls.push(tool)
    throw new Error('not connected')
  }
  const closing = new AbortController()
  expect(await askInBox(call, PROMPTS, closing.signal)).toStrictEqual({})
  closing.abort()
  expect(calls).toEqual(['prompt-user', 'withdraw-prompt'])
})
