/** Passes a notice on, or `undefined` for none. */
export type Filter = (text: string | undefined) => string | undefined

/**
 * A filter that passes each distinct notice the first time it sees it and
 * none after, so a refusal that repeats at every turn is told once.
 */
export const firstSight = (): Filter => {
  const seen = new Set<string>()

  return text => {
    if (text === undefined || seen.has(text)) return undefined
    seen.add(text)

    return text
  }
}

/** The notice for `action` failing before it could report a result. */
export const failureNotice =
  (action: string) =>
  (error: unknown): string =>
    `could not ${action}: ${error instanceof Error ? error.message : String(error)}`
