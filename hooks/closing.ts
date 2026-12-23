/** A signal of the hook's own that also aborts with the engine's. */
type Closing = {
  readonly signal: AbortSignal
  /** Aborts the signal and stops listening to the engine's. */
  readonly close: () => void
}

/** A signal that aborts when `close` is called or `parent` aborts, or at once if it already has. */
export const closingWith = (parent: AbortSignal): Closing => {
  const own = new AbortController()
  const close = (): void => {
    parent.removeEventListener('abort', close)
    own.abort()
  }
  parent.addEventListener('abort', close)
  if (parent.aborted) close()

  return { signal: own.signal, close }
}
