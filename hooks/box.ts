import type { McpToolResult } from 'claude-code'
import { outcomeOf, type Outcome, type Prompt } from './question'

/** Calls a tool of the flummux MCP server. */
type Call = (tool: string, args: Record<string, unknown>) => Promise<McpToolResult>

/** How asking a call's questions in boxes ended. */
type BoxResult = {
  /** Claude's own question text to answer, only when every prompt was answered. */
  readonly answers?: Readonly<Record<string, string>>
  /** What to tell the person. */
  readonly notice?: string
}

type Answer = readonly [question: string, answer: string]

/** Takes a prompt's box down. A box that cannot be taken down is left as it is. */
const withdraw = (call: Call, id: string): void => {
  void call('withdraw-prompt', { id }).catch(() => undefined)
}

/** Asks one prompt, withdrawing it if `signal` aborts or its call fails while it may be up. */
const ask = async (call: Call, prompt: Prompt, signal: AbortSignal): Promise<Outcome> => {
  const { id } = prompt.args
  const close = (): void => {
    withdraw(call, id)
  }
  signal.addEventListener('abort', close, { once: true })
  const outcome = await call('prompt-user', prompt.args)
    .then(result => outcomeOf(prompt.question, result))
    .catch((): Outcome => ({ kind: 'failed' }))
  signal.removeEventListener('abort', close)
  if (outcome.kind === 'failed' && !signal.aborted) withdraw(call, id)

  return outcome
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
