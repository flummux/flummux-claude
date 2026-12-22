import type { SessionState } from 'claude-code'

/** Why Claude wants the person to look at its pane. */
export type Attention = 'finished' | 'waiting'

/** The state a session starts in, before any change is raised. */
export const START: SessionState = { status: 'idle' }

/**
 * Whether the change from `previous` to `current` calls for the person's
 * attention: a prompt now waits on them, or a turn has ended. A dialog the
 * person opened themselves, and a change that repeats the state heard last,
 * call for none.
 */
export const attentionFor = (
  previous: SessionState,
  current: SessionState,
): Attention | undefined =>
  current.status === previous.status && current.waitingFor === previous.waitingFor
    ? undefined
    : current.status === 'waiting' && current.waitingFor !== 'dialog open'
      ? 'waiting'
      : current.status === 'idle' && previous.status === 'busy'
        ? 'finished'
        : undefined

/** Hears each state in turn and says whether its change calls for attention. */
export type Follower = (state: SessionState) => Attention | undefined

/**
 * A follower of the session's state, from `START` on. It alone holds the state
 * heard last, and swaps it before it returns, so states that arrive close
 * together are each compared with the one before.
 */
export const attentionFollower = (): Follower => {
  let last = START

  return state => {
    const attention = attentionFor(last, state)
    last = state

    return attention
  }
}
