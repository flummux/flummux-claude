import type { McpToolResult } from 'claude-code'
import { outcomeOf, type Outcome, type Prompt } from './question'

/** Calls a tool of the flummux MCP server. */
export type Call = (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** How asking a call's questions in boxes ended. */
type BoxResult = {
  /** Claude's own question text to answer, only when every prompt was answered. */
  readonly answers?: Readonly<Record<string, string>>
  /** What to tell the person. */
  readonly notice?: string
}

/**
 * How many seconds one call waits for an answer. It stays under the two minutes
 * after which Claude Code, by default, moves an MCP call to a background task,
 * whose result never reaches the mod.
 */
const WAIT_SECONDS = 90

type Answer = readonly [question: string, answer: string]

/** Takes a prompt's box down. A box that cannot be taken down is left as it is. */
const withdraw = async (call: Call, id: string): Promise<void> => {
  try {
    await call('withdraw-prompt', { id })
  } catch {
    // Nothing more can be done, and the dialog still takes the answer.
  }
}

/**
 * What flummux says about one prompt, asked for in one call after another while
 * it is pending and `signal` has not aborted. A call that throws or rejects has
 * failed.
 */
const reply = async (
  call: Call,
  { question, args }: Prompt,
  signal: AbortSignal,
): Promise<Outcome> => {
  const wait = async (tool: string, sent: Record<string, unknown>): Promise<Outcome> => {
    const outcome = outcomeOf(question, await call(tool, { ...sent, wait: WAIT_SECONDS }))

    return outcome.kind === 'pending' && !signal.aborted
      ? wait('await-prompt', { id: args.id })
      : outcome
  }
  try {
    return await wait('prompt-user', args)
  } catch {
    return { kind: 'failed' }
  }
}

/** Asks one prompt, withdrawing it if `signal` aborts or a call for it fails while it may be up. */
const ask = async (call: Call, prompt: Prompt, signal: AbortSignal): Promise<Outcome> => {
  const { id } = prompt.args
  const close = (): void => {
    void withdraw(call, id)
  }
  signal.addEventListener('abort', close, { once: true })
  try {
    const outcome = await reply(call, prompt, signal)
    if (outcome.kind === 'failed' && !signal.aborted) close()

    return outcome
  } finally {
    signal.removeEventListener('abort', close)
  }
}

const askRest = async (
  call: Call,
  prompts: readonly Prompt[],
  signal: AbortSignal,
  answers: readonly Answer[],
): Promise<BoxResult> => {
  if (signal.aborted) return {}
  const [prompt, ...rest] = prompts
  if (prompt === undefined) {
    return answers.length === 0 ? {} : { answers: Object.fromEntries(answers) }
  }
  const outcome = await ask(call, prompt, signal)
  if (outcome.kind === 'refused') return { notice: outcome.notice }
  if (outcome.kind !== 'answered') return {}

  return askRest(call, rest, signal, [...answers, [prompt.question.question, outcome.answer]])
}

/**
 * Asks the prompts in boxes, one after another, until one goes unanswered or
 * `signal` aborts, which also withdraws the open one. It never rejects.
 */
export const askInBox = async (
  call: Call,
  prompts: readonly Prompt[],
  signal: AbortSignal,
): Promise<BoxResult> => askRest(call, prompts, signal, [])
