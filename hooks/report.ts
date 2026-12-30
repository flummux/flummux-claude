import type { SessionState } from 'claude-code'
import type { Call } from './box'
import { failureNotice } from './notice'
import { textOf } from './result'

/** What flummux can be told about Claude, in flummux's words. */
export type Reported = 'working' | 'waiting' | 'idle'

/**
 * The word for `state`, or `undefined` for a dialog the person opened, which
 * says nothing about Claude and leaves the last word standing.
 */
export const reportedFor = (state: SessionState): Reported | undefined =>
  state.status === 'busy'
    ? 'working'
    : state.status === 'waiting' && state.waitingFor === 'dialog open'
      ? undefined
      : state.status

/** Resolves to the way to call flummux, or `undefined` when there is none. It never rejects. */
type Connect = () => Promise<Call | undefined>

/**
 * Takes the state, or `undefined` for no change, and sends the newest one it
 * was given unless flummux was sent that last. Finding no way to call flummux
 * forgets what was sent, since flummux drops the state with the connection. It
 * resolves to what to tell the person, if anything, and never rejects.
 */
export type Reporter = (
  state: Reported | undefined,
  connect: Connect,
) => Promise<string | undefined>

/**
 * Failures after which no report of the session can succeed, and which say
 * nothing the person has to hear: Claude Code or the bridge knows no such
 * tool, or this flummux server has no pane of Claude's.
 */
const IMPOSSIBLE = [
  'no connected MCP tool',
  'there is no tool named',
  'no pane to report a state for',
]

/** What flummux says when it asked the person to confirm a report and they said no. */
const DECLINED = 'the user refused it'

/** Sends one report. The notice for its failure, or `undefined` when flummux took it. */
const failureOf = async (call: Call, state: Reported): Promise<string | undefined> => {
  const notice = failureNotice('tell flummux what Claude is doing')
  try {
    const result = await call('report-state', { state })

    return result.isError ? notice(textOf(result)) : undefined
  } catch (error) {
    return notice(error)
  }
}

/**
 * A reporter for one session, which is idle until told otherwise. It has one
 * call open at a time and picks the state when it makes the call, so an old
 * state never replaces a newer one. It stops for good once reports cannot
 * succeed or the person declined one.
 */
export const reporter = (): Reporter => {
  let newest: Reported = 'idle'
  let sent: Reported | undefined
  let isOver = false
  let queue: Promise<unknown> = Promise.resolve()

  const send = async (connect: Connect): Promise<string | undefined> => {
    if (isOver) return undefined
    const call = await connect()
    if (call === undefined) {
      sent = undefined

      return undefined
    }
    if (newest === sent) return undefined
    sent = newest
    const failure = await failureOf(call, sent)
    if (failure === undefined) return undefined
    const isImpossible = IMPOSSIBLE.some(reason => failure.includes(reason))
    isOver = isImpossible || failure.includes(DECLINED)

    return isImpossible ? undefined : failure
  }

  return async (state, connect) => {
    newest = state ?? newest
    const report = queue.then(async () => send(connect))
    queue = report

    return report
  }
}
