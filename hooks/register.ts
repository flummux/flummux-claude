import type { BuiltinToolInputs, EngineInterface, Frozen, Register } from 'claude-code'
import { attentionFollower, type Attention } from './attention'
import { askInBox, type Call } from './box'
import { SERVER, bridgeNotices } from './bridge'
import { closingWith } from './closing'
import { PULSE_SECONDS, highlightNotice } from './highlight'
import { failureNotice, firstSight } from './notice'
import { once } from './once'
import { namedFor, promptsFor, type Prompt } from './question'
import { reportedFor, reporter, type Reported, type Reporter } from './report'
import { verdicts } from './verdict'

const toast =
  ($: EngineInterface) =>
  (text: string | undefined): void => {
    if (text !== undefined) $.ui.toast(text)
  }

/** How long Claude Code shows a toast that does not say, in milliseconds. */
const TOAST_MS = 4000

/**
 * Toasts each notice once the one before has had its time. Where the
 * transcript goes to the terminal's scrollback, Claude Code shows one toast of
 * a plugin at a time, and the next takes its place at once.
 */
const toastInTurn =
  ($: EngineInterface) =>
  (notices: readonly (string | undefined)[]): void => {
    const [first, ...later] = notices.filter(notice => notice !== undefined)
    toast($)(first)
    later.forEach((notice, index) => {
      $.clock.after((index + 1) * TOAST_MS, () => {
        toast($)(notice)
      })
    })
  }

const highlight = async ($: EngineInterface, attention: Attention): Promise<string | undefined> => {
  const bridge = await $.mcp.connect(SERVER)

  return bridge.isConnected
    ? highlightNotice(
        await $.mcp.call(bridge.server, 'highlight-pane', { duration: PULSE_SECONDS[attention] }),
      )
    : undefined
}

type Questions = BuiltinToolInputs['AskUserQuestion']['questions']

/** The questions as an answer carries them: every field kept, in arrays of their own. */
const copyOf = (questions: Frozen<Questions>): Questions =>
  questions.map(question => ({
    ...question,
    options: question.options.map(option => ({ ...option })),
  }))

/** As `promptsFor`, but a call it cannot read gives `undefined` and stays in the dialog. */
const readablePrompts = (...call: Parameters<typeof promptsFor>): readonly Prompt[] | undefined => {
  try {
    return promptsFor(...call)
  } catch {
    return undefined
  }
}

const none = (): undefined => undefined

/**
 * The way to call flummux's tools for the pane Claude runs in, or `undefined` in
 * a headless session, outside a flummux pane or without a connected bridge.
 */
const paneCall = async (
  $: EngineInterface,
  isInteractive: Promise<boolean>,
): Promise<Call | undefined> => {
  if (!(await isInteractive)) return undefined
  if ((await $.env.get('FLUMMUX_PANE')) === undefined) return undefined
  const bridge = await $.mcp.connect(SERVER)

  return bridge.isConnected
    ? async (tool, args) => $.mcp.call(bridge.server, tool, args)
    : undefined
}

/** Reports `state`, or without one the newest known, and gives what to tell the person. */
const report = async (
  $: EngineInterface,
  reports: Reporter,
  isInteractive: Promise<boolean>,
  state?: Reported,
): Promise<string | undefined> => reports(state, async () => paneCall($, isInteractive).catch(none))

type Session = {
  /** Whether a person is at the prompt, known once the session started. */
  readonly isInteractive: Promise<boolean>
  /** Tells the person a notice, once. */
  readonly tell: (text: string | undefined) => void
}

/** The prompts for a call's questions, before the project is named. */
type Asking = {
  readonly prompts: readonly Prompt[]
  /** Whether Claude Code lets the call be asked. Pending until it has decided. */
  readonly mayAsk: Promise<boolean>
  /** Aborts when the box is no longer wanted. */
  readonly signal: AbortSignal
}

/** The prompts with the session's project named, or as they are when it cannot be read. */
const named = async (
  $: EngineInterface,
  prompts: readonly Prompt[],
): Promise<readonly Prompt[]> => {
  try {
    const root = await $.session.root()

    return prompts.map(prompt => namedFor(root, prompt))
  } catch {
    return prompts
  }
}

/**
 * The answers given in flummux's box, or `undefined` when it gave none or none
 * can show. It never rejects: the dialog is there whatever fails here.
 */
const openBox = async (
  $: EngineInterface,
  { isInteractive, tell }: Session,
  { prompts, mayAsk, signal }: Asking,
): Promise<Readonly<Record<string, string>> | undefined> => {
  try {
    if (!(await mayAsk)) return undefined
    const call = await paneCall($, isInteractive)
    if (call === undefined) return undefined
    const { answers, notice } = await askInBox(call, await named($, prompts), signal)
    tell(notice)

    return answers
  } catch {
    return undefined
  }
}

/**
 * Registers the mod's hooks. The `flummux mcp` server itself comes from
 * `mcp/servers.json`. At session start the mod checks that it connected and
 * tells the person when it did not, without holding up the start.
 * It follows what the session is doing and, in an interactive session, asks
 * flummux to highlight Claude's own pane whenever a turn ends or a prompt
 * waits on the person. In such a session inside a flummux pane it also reports
 * to flummux whether Claude is working, waiting or idle, at the start and at
 * each change, and asks flummux to show Claude's questions in a box beside
 * Claude's own dialog, unless Claude Code denies them, and takes whichever
 * answer comes first.
 */
export const register: Register = on => {
  const fresh = firstSight()
  const follow = attentionFollower()
  // Only `session.start` says whether a person is at the prompt, and a state
  // or a question can be heard before it: the highlight, the report and the box
  // wait for the answer, not the event.
  const interactive = once<boolean>()
  const reports = reporter()
  const waiting = verdicts()

  on('session.start', async ($, e, next) => {
    interactive.settle(e.isInteractive)
    const started = await next(e)
    void $.mcp
      .connect(SERVER)
      .then(bridgeNotices, (error: unknown) => [
        failureNotice('check the flummux MCP server')(error),
      ])
      .then(notices => notices.map(fresh))
      .then(toastInTurn($))
    void report($, reports, interactive.value).then(fresh).then(toast($))

    return started
  })

  on('session.state', async ($, e, next) => {
    const attention = follow(e)
    if (attention !== undefined) {
      void interactive.value
        .then(async isInteractive => (isInteractive ? highlight($, attention) : undefined))
        .catch(failureNotice('highlight this pane in flummux'))
        .then(fresh)
        .then(toast($))
    }
    void report($, reports, interactive.value, reportedFor(e)).then(fresh).then(toast($))

    return next(e)
  })

  on('tool.check', { tool: 'AskUserQuestion' }, async (_, e, next) => {
    const verdict = await next(e)
    waiting.tell(e.tool_use_id, verdict.decision !== 'deny')

    return verdict
  })

  on('tool.call', { tool: 'AskUserQuestion' }, async ($, e, next) => {
    const prompts = readablePrompts(e.tool_use_id, e.questions)
    if (prompts === undefined) return next(e)

    const { signal, close } = closingWith(next.signal)
    const tell = (text: string | undefined): void => {
      toast($)(fresh(text))
    }
    const session = { isInteractive: interactive.value, tell }
    const mayAsk = waiting.expect(e.tool_use_id)
    try {
      const dialog = next(e)
      const box = openBox($, session, { prompts, mayAsk, signal })
      const answers = await Promise.race([dialog.then(none, none), box])

      return answers === undefined
        ? await dialog
        : { result: { questions: copyOf(e.questions), answers } }
    } finally {
      close()
      waiting.forget(e.tool_use_id)
    }
  })
}
