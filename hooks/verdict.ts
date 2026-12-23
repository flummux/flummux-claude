import { once, type Once } from './once'

/** What calls wait to hear: whether each may be asked. */
type Verdicts = {
  /** Starts waiting for a call's verdict. */
  readonly expect: (callId: string) => Promise<boolean>
  /** Tells the call that waits under this id, if any. */
  readonly tell: (callId: string | undefined, mayAsk: boolean) => void
  /** Stops waiting. */
  readonly forget: (callId: string) => void
}

/** The verdicts of the calls under way, each heard only by the call it is about. */
export const verdicts = (): Verdicts => {
  const waiting = new Map<string, Once<boolean>>()

  return {
    expect: async callId => {
      const verdict = once<boolean>()
      waiting.set(callId, verdict)

      return verdict.value
    },
    tell: (callId, mayAsk) => {
      if (callId !== undefined) waiting.get(callId)?.settle(mayAsk)
    },
    forget: callId => {
      waiting.delete(callId)
    },
  }
}
