/** A value that is told once, later. */
export type Once<T> = {
  readonly value: Promise<T>
  readonly settle: (value: T) => void
}

/** A value to be told later: the first `settle` decides it. */
export const once = <T>(): Once<T> => {
  let settle: (value: T) => void = () => undefined
  const value = new Promise<T>(resolve => {
    settle = resolve
  })

  return { value, settle }
}
