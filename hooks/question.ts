import type { McpToolResult } from 'claude-code'
import { textOf } from './result'

/** A choice of a question, as Claude wrote it. */
type Option = { readonly label: string; readonly description?: string }

/** A question of an `AskUserQuestion` call. One that takes text or a number has no options. */
type Question = {
  readonly question: string
  readonly header: string
  readonly multiSelect: boolean
  readonly options?: readonly Option[]
}

/** What `prompt-user` takes, but for how long to wait. */
type PromptArgs = {
  readonly id: string
  readonly title?: string
  readonly text: string
  readonly options: readonly { readonly label: string; readonly description?: string }[]
  readonly multiple: boolean
  readonly allow_text: true
}

/** A question as Claude asked it, beside what flummux is sent for it. */
export type Prompt = { readonly question: Question; readonly args: PromptArgs }

/** What a `prompt-user` or `await-prompt` result means for the question it is about. */
export type Outcome =
  | { readonly kind: 'answered'; readonly answer: string }
  /**
   * The question is over and no box is up for it, whatever flummux's reason:
   * for example, the person closed the box, or can see Claude's pane
   * (`pane-visible`), so none was shown. Claude's dialog takes the answer.
   */
  | { readonly kind: 'unanswered' }
  /** The question is still open, and can be waited for again. */
  | { readonly kind: 'pending' }
  | { readonly kind: 'refused'; readonly notice: string }
  | { readonly kind: 'failed' }

/** How a tool error starts when the `[agents]` policy refused it. */
const DENIAL = 'client.prompt denied: '

const FAILED: Outcome = { kind: 'failed' }
const UNANSWERED: Outcome = { kind: 'unanswered' }
const PENDING: Outcome = { kind: 'pending' }

/** Replaces the whitespace flummux would draw as U+FFFD, keeping line breaks. */
const lines = (text: string): string => text.replaceAll('\r\n', '\n').replaceAll('\t', ' ')

/** As `lines`, for the fields flummux draws on a single line. */
const oneLine = (text: string): string => lines(text).replaceAll('\n', ' ')

/** Whether `text` holds from `min` to `max` characters, as flummux counts them. */
const within = (text: string, min: number, max: number): boolean => {
  const { length } = Array.from(text)

  return length >= min && length <= max
}

/** The most characters flummux takes in a title. */
const TITLE_MAX = 64

/** Whether a question uses what the box cannot show: a preview, or another kind of answer. */
const beyondTheBox = (question: Question, options: readonly Option[]): boolean =>
  ('kind' in question && question.kind !== undefined && question.kind !== 'choice') ||
  options.some(option => 'preview' in option && option.preview !== undefined)

const fits = (args: PromptArgs): boolean =>
  within(args.text, 1, 2000) &&
  within(args.title ?? '', 0, TITLE_MAX) &&
  args.options.length >= 1 &&
  args.options.length <= 9 &&
  args.options.every(
    option => within(option.label, 1, 100) && within(option.description ?? '', 0, 500),
  )

/**
 * The helper line a session may send under a question, though the input type
 * does not list it, set off by a blank line. Without one, nothing.
 */
const helperOf = (question: Question): string =>
  'description' in question &&
  typeof question.description === 'string' &&
  question.description !== ''
    ? `\n\n${lines(question.description)}`
    : ''

const argsFor = (id: string, question: Question, options: readonly Option[]): PromptArgs => ({
  id,
  ...(question.header === '' ? {} : { title: oneLine(question.header) }),
  text: lines(question.question) + helperOf(question),
  options: options.map(({ label, description = '' }) => ({
    label: oneLine(label),
    ...(description === '' ? {} : { description: lines(description) }),
  })),
  multiple: question.multiSelect,
  allow_text: true,
})

/** The prompt that asks one question, or `undefined` when a box cannot show it. */
const promptFor = (id: string, question: Question): Prompt | undefined => {
  const { options } = question
  if (options === undefined || beyondTheBox(question, options)) return undefined
  const args = argsFor(id, question, options)

  return fits(args) ? { question, args } : undefined
}

/**
 * The prompts that ask a call's questions in order, or `undefined` when any of
 * them cannot be shown in a box, so the whole call stays in Claude's dialog.
 */
export const promptsFor = (
  callId: string,
  questions: readonly Question[],
): readonly Prompt[] | undefined => {
  const prompts = questions
    .map((question, index) => promptFor(`${callId}:${String(index)}`, question))
    .filter(prompt => prompt !== undefined)

  return prompts.length === questions.length ? prompts : undefined
}

/** `name` in at most `room` characters, ending in `…` when it is cut. */
const cutTo = (room: number, name: string): string =>
  within(name, 0, room)
    ? name
    : `${Array.from(name)
        .slice(0, room - 1)
        .join('')}…`

/**
 * The prompt with the project that asks named before its title. The project is
 * the last folder of `root`, cut where the title would grow too long. A root
 * with no folder name, or a title that leaves no room, changes nothing.
 */
export const namedFor = (root: string, prompt: Prompt): Prompt => {
  const project = oneLine(root.split('/').findLast(folder => folder !== '') ?? '')
  const { title } = prompt.args
  const suffix = title === undefined ? '' : ` · ${title}`
  const room = TITLE_MAX - Array.from(suffix).length

  return project === '' || room <= 1
    ? prompt
    : { ...prompt, args: { ...prompt.args, title: cutTo(room, project) + suffix } }
}

/** The JSON in the last text block, where the engine puts a structured result. */
const jsonOf = (result: McpToolResult): unknown => {
  const text = result.content.findLast(block => block.text !== undefined)?.text
  if (text === undefined) return undefined
  try {
    return JSON.parse(text) as unknown
  } catch {
    return undefined
  }
}

const isRecord = (value: unknown): value is Readonly<Record<string, unknown>> =>
  typeof value === 'object' && value !== null

/** Whether `value` lists indexes of the question's options. */
const isChosen = (question: Question, value: unknown): value is readonly number[] =>
  Array.isArray(value) &&
  value.every(index => typeof index === 'number' && question.options?.[index] !== undefined)

const answerOf = (question: Question, chosen: readonly number[], text: string | null): Outcome => {
  const answer = [...chosen.map(index => question.options?.[index]?.label), text]
    .filter(part => part !== undefined && part !== null && part !== '')
    .join(', ')

  return answer === '' ? UNANSWERED : { kind: 'answered', answer }
}

/**
 * What a `prompt-user` or `await-prompt` result says about `question`. An
 * answer is worded with the labels as Claude wrote them, not as they were sent
 * to flummux.
 */
export const outcomeOf = (question: Question, result: McpToolResult): Outcome => {
  if (result.isError) {
    const text = textOf(result)

    return text.startsWith(DENIAL)
      ? { kind: 'refused', notice: `flummux did not show Claude's question: ${text}` }
      : FAILED
  }
  const reply = jsonOf(result)
  if (!isRecord(reply)) return FAILED
  const { result: ended, chosen, text } = reply
  if (ended === 'unanswered') return UNANSWERED
  if (ended === 'pending') return PENDING

  return ended === 'answered' &&
    isChosen(question, chosen) &&
    (typeof text === 'string' || text === null)
    ? answerOf(question, chosen, text)
    : FAILED
}
