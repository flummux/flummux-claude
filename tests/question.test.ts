import type { McpToolResult } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { outcomeOf, promptsFor } from '../hooks/question'

const COLOUR = {
  question: 'Which colour?',
  header: 'Colour',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'Warm' },
    { label: 'Blue', description: '' },
  ],
}

const single = { ...COLOUR, multiSelect: false }
const multi = { ...COLOUR, multiSelect: true }

const error = (text: string): McpToolResult => ({
  content: [{ type: 'text', text }],
  isError: true,
})

const json = (value: unknown): McpToolResult => ({
  content: [{ type: 'text', text: JSON.stringify(value) }],
  isError: false,
})

test('a question becomes a prompt that also takes text', () => {
  expect(promptsFor('toolu_1', [COLOUR])?.map(p => p.args)).toStrictEqual([
    {
      id: 'toolu_1:0',
      title: 'Colour',
      text: 'Which colour?',
      options: [{ label: 'Red', description: 'Warm' }, { label: 'Blue' }],
      multiple: false,
      allow_text: true,
    },
  ])
})

test('an empty header is left out', () => {
  expect(promptsFor('t', [{ ...COLOUR, header: '' }])?.[0]?.args).not.toHaveProperty('title')
})

test('each question of a call has its own id', () => {
  const two = [COLOUR, { ...COLOUR, question: 'And now?' }]
  expect(promptsFor('t', two)?.map(p => p.args.id)).toEqual(['t:0', 't:1'])
})

test('one question the box cannot show keeps the whole call in the dialog', () => {
  const [red, blue] = [
    { label: 'Red', description: '' },
    { label: 'Blue', description: '' },
  ]
  const unfit = [
    { ...COLOUR, options: [{ ...red, preview: '<b>' }, blue] },
    { ...COLOUR, kind: 'number' },
    { ...COLOUR, question: '' },
    { ...COLOUR, question: 'x'.repeat(2001) },
    { ...COLOUR, header: 'x'.repeat(65) },
    { ...COLOUR, options: [{ ...red, label: 'x'.repeat(101) }, blue] },
    { ...COLOUR, options: [{ ...red, description: 'x'.repeat(501) }, blue] },
    { ...COLOUR, options: Array.from({ length: 10 }, () => red) },
    { ...COLOUR, options: [{ ...red, label: '' }, blue] },
    { ...COLOUR, options: [] },
  ]
  expect(unfit.map(q => promptsFor('t', [COLOUR, q]))).toEqual(unfit.map(() => undefined))
})

test('a question at every limit is shown', () => {
  const option = { label: 'x'.repeat(100), description: 'x'.repeat(500) }
  const full = {
    question: 'x'.repeat(2000),
    header: 'x'.repeat(64),
    multiSelect: false,
    kind: 'choice',
    options: Array.from({ length: 9 }, () => option),
  }
  expect(promptsFor('t', [full])?.map(p => p.args)).toStrictEqual([
    {
      id: 't:0',
      title: full.header,
      text: full.question,
      options: full.options,
      multiple: false,
      allow_text: true,
    },
  ])
})

test('an option without a description is sent without one', () => {
  const bare = { ...COLOUR, options: [{ label: 'Red' }, { label: 'Blue' }] }
  expect(promptsFor('t', [bare])?.[0]?.args.options).toStrictEqual(bare.options)
})

test('a question without options keeps the whole call in the dialog', () => {
  const { question, header, multiSelect } = COLOUR
  const open = { question, header, multiSelect }
  expect(promptsFor('t', [COLOUR, open])).toBe(undefined)
  const typed = { ...open, kind: 'text' }
  expect(promptsFor('t', [typed, COLOUR])).toBe(undefined)
})

test('lengths count characters, not UTF-16 units', () => {
  expect(promptsFor('t', [{ ...COLOUR, question: '😀'.repeat(2000) }])).toHaveLength(1)
})

test("a question's helper line is shown under it", () => {
  const helped = { ...COLOUR, description: 'Only the warm one is in stock.' }
  expect(promptsFor('t', [helped])?.[0]?.args.text).toBe(
    'Which colour?\n\nOnly the warm one is in stock.',
  )
})

test('an empty helper line adds nothing', () => {
  const helped = { ...COLOUR, description: '' }
  expect(promptsFor('t', [helped])?.[0]?.args.text).toBe('Which colour?')
})

test('a helper line is cleaned as the question is', () => {
  const helped = { ...COLOUR, description: 'One\r\n\ttwo' }
  expect(promptsFor('t', [helped])?.[0]?.args.text).toBe('Which colour?\n\nOne\n two')
})

test('a question and helper line too long together stay in the dialog', () => {
  const long = { ...COLOUR, question: 'x'.repeat(1000), description: 'y'.repeat(999) }
  expect(promptsFor('t', [long])).toBe(undefined)
})

test('whitespace flummux would draw as U+FFFD is replaced, and the question kept', () => {
  const messy = {
    ...COLOUR,
    question: 'One\r\n\ttwo',
    header: 'A\nB',
    options: [
      { label: 'Red\nish', description: 'a\r\nb' },
      { label: 'Blue', description: '' },
    ],
  }
  const prompt = promptsFor('t', [messy])?.[0]
  expect(prompt?.args).toMatchObject({
    text: 'One\n two',
    title: 'A B',
    options: [{ label: 'Red ish', description: 'a\nb' }, { label: 'Blue' }],
  })
  expect(prompt?.question).toEqual(messy)
  expect(outcomeOf(messy, json({ result: 'answered', chosen: [0], text: null }))).toEqual({
    kind: 'answered',
    answer: 'Red\nish',
  })
})

test('chosen options and typed text make the answer', () => {
  const answered = (chosen: number[], text: string | null) =>
    json({ result: 'answered', chosen, text })
  expect(outcomeOf(single, answered([1], null))).toEqual({ kind: 'answered', answer: 'Blue' })
  expect(outcomeOf(single, answered([], 'Teal'))).toEqual({ kind: 'answered', answer: 'Teal' })
  expect(outcomeOf(multi, answered([0, 1], 'Teal'))).toEqual({
    kind: 'answered',
    answer: 'Red, Blue, Teal',
  })
})

test('an answer that says nothing is no answer', () => {
  expect(outcomeOf(multi, json({ result: 'answered', chosen: [], text: null })).kind).toBe(
    'unanswered',
  )
  expect(outcomeOf(multi, json({ result: 'answered', chosen: [], text: '' })).kind).toBe(
    'unanswered',
  )
})

test('a question that ended without an answer is unanswered', () => {
  expect(outcomeOf(single, json({ result: 'unanswered', reason: 'dismissed' })).kind).toBe(
    'unanswered',
  )
})

test('only a policy refusal is told', () => {
  const denied = 'client.prompt denied: not in [agents] allow'
  expect(outcomeOf(single, error(denied))).toEqual({
    kind: 'refused',
    notice: `flummux did not show Claude's question: ${denied}`,
  })
  expect(outcomeOf(single, error('unknown tool: prompt-user')).kind).toBe('failed')
})

test('a result that cannot be read is a failure', () => {
  const bad = [
    { content: [], isError: false },
    { content: [{ type: 'text', text: 'not json' }], isError: false },
    json(null),
    json({ result: 'answered', chosen: 'Red', text: null }),
    json({ result: 'answered', chosen: [2], text: null }),
    json({ result: 'answered', chosen: [-1], text: null }),
    json({ result: 'answered', chosen: [0.5], text: null }),
    json({ result: 'answered', chosen: [0] }),
    json({ result: 'answered', chosen: [0], text: 5 }),
    json({ result: 'later', chosen: [0], text: null }),
  ]
  expect(bad.map(r => outcomeOf(single, r).kind)).toEqual(bad.map(() => 'failed'))
})

test('the last text block is the one read', () => {
  const reply = JSON.stringify({ result: 'answered', chosen: [1], text: null })
  const content = ['not json', reply].map(text => ({ type: 'text', text }))
  expect(outcomeOf(single, { content, isError: false })).toEqual({
    kind: 'answered',
    answer: 'Blue',
  })
})
