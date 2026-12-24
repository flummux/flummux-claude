import type { McpToolResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { askInBox } from '../hooks/box'
import { promptsFor } from '../hooks/question'
import { PANE_VISIBLE } from './support'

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

const PENDING = result(JSON.stringify({ result: 'pending' }))

type Reply = () => Promise<McpToolResult>

const replies =
  (value: McpToolResult): Reply =>
  async () =>
    Promise.resolve(value)

/** A `call` that records what it is asked and answers each call that waits in turn. */
const flummux = (...waits: readonly Reply[]) => {
  const calls: (readonly [string, unknown])[] = []
  const sent: unknown[] = []
  const queue = [...waits]
  const call = async (tool: string, args: Record<string, unknown>) => {
    calls.push([tool, args['id']])
    if (tool === 'withdraw-prompt') return Promise.resolve(result('{}'))
    sent.push(args)

    return queue.shift()?.() ?? Promise.resolve(result('{}'))
  }

  return { calls, sent, call }
}

/** A call left open until the test answers or fails it. */
const held = () => {
  let answerWith: (value: McpToolResult) => void = () => undefined
  let failWith: (error: Error) => void = () => undefined
  let begin: () => void = () => undefined
  const begun = new Promise<void>(resolve => {
    begin = resolve
  })
  const pending = new Promise<McpToolResult>((resolve, reject) => {
    answerWith = resolve
    failWith = reject
  })

  const reply = async () => {
    begin()

    return pending
  }

  return { reply, begun, answerWith, failWith }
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

/** A box closed while a call for its first prompt was open, after `earlier` ones. */
const closedWhileOpen = async (...earlier: readonly Reply[]) => {
  const last = held()
  const { calls, call } = flummux(...earlier, last.reply)
  const closing = new AbortController()
  const ended = askInBox(call, PROMPTS, closing.signal)
  await last.begun
  closing.abort()

  return { last, calls, ended }
}

const ASKED = ['prompt-user', 't:0']
const WAITED = ['await-prompt', 't:0']
const WITHDRAWN = ['withdraw-prompt', 't:0']

test('closing withdraws the open prompt and asks no more', async () => {
  const { last, calls, ended } = await closedWhileOpen()
  expect(calls).toEqual([ASKED, WITHDRAWN])
  last.answerWith(answer(0))
  expect(await ended).toStrictEqual({})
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
  const { last, calls, ended } = await closedWhileOpen()
  last.failWith(new Error('cancelled'))
  expect(await ended).toStrictEqual({})
  expect(calls).toEqual([ASKED, WITHDRAWN])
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

test('a pending prompt is waited for until it is answered', async () => {
  const { calls, sent, call } = flummux(replies(PENDING), replies(PENDING), replies(answer(1)))
  expect(await askInBox(call, PROMPTS.slice(0, 1), open())).toStrictEqual({
    answers: { 'First?': 'B' },
  })
  expect(calls).toEqual([ASKED, WAITED, WAITED])
  const again = { id: 't:0', wait: 90 }
  expect(sent).toStrictEqual([{ ...PROMPTS[0]?.args, wait: 90 }, again, again])
})

test('the next prompt is asked only after a pending one is answered', async () => {
  const wait = held()
  const { calls, call } = flummux(replies(PENDING), wait.reply, replies(answer(1)))
  const ended = askInBox(call, PROMPTS, open())
  await wait.begun
  expect(calls).toEqual([ASKED, WAITED])
  wait.answerWith(answer(0))
  expect(await ended).toStrictEqual({ answers: { 'First?': 'A', 'Second?': 'B' } })
  expect(calls).toEqual([ASKED, WAITED, ['prompt-user', 't:1']])
})

test('a pending prompt that is dismissed ends the box', async () => {
  const { calls, call } = flummux(replies(PENDING), replies(DISMISSED))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
  expect(calls).toEqual([ASKED, WAITED])
})

test("a prompt that ends because Claude's pane is visible ends the box", async () => {
  const NEXT = ['prompt-user', 't:1']
  const cases = [
    { earlier: [], asked: [ASKED] },
    { earlier: [PENDING], asked: [ASKED, WAITED] },
    { earlier: [answer(0)], asked: [ASKED, NEXT] },
    { earlier: [answer(0), PENDING], asked: [ASKED, NEXT, ['await-prompt', 't:1']] },
  ]
  for (const { earlier, asked } of cases) {
    const { calls, call } = flummux(...[...earlier, result(PANE_VISIBLE)].map(replies))
    expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
    expect(calls).toEqual(asked)
  }
})

test('closing while a pending prompt is waited for withdraws it once and waits no more', async () => {
  for (const late of [PENDING, answer(0)]) {
    const { last, calls, ended } = await closedWhileOpen(replies(PENDING))
    expect(calls).toEqual([ASKED, WAITED, WITHDRAWN])
    last.answerWith(late)
    expect(await ended).toStrictEqual({})
    expect(calls).toHaveLength(3)
  }
})

test('a wait that fails withdraws the prompt', async () => {
  const failures: readonly Reply[] = [
    async () => Promise.reject(new Error('timed out')),
    replies(result('unknown prompt', true)),
  ]
  for (const failure of failures) {
    const { calls, call } = flummux(replies(PENDING), failure)
    expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
    expect(calls).toEqual([ASKED, WAITED, WITHDRAWN])
  }
})

test('a refusal while waiting is passed on', async () => {
  const refusal = replies(result('client.prompt denied: no', true))
  const { calls, call } = flummux(replies(PENDING), refusal)
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({
    notice: "flummux did not show Claude's question: client.prompt denied: no",
  })
  expect(calls).toEqual([ASKED, WAITED])
})

test('a flummux that does not know wait leaves the dialog', async () => {
  const unknown = 'unknown field `wait`, expected one of `id`, `title`, `text`'
  const { calls, call } = flummux(replies(result(unknown, true)))
  expect(await askInBox(call, PROMPTS, open())).toStrictEqual({})
  expect(calls).toEqual([ASKED, WITHDRAWN])
})
