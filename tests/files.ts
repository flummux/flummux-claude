import type { FsEntry } from 'claude-code'

/** What Claude Code saved, by path. A test may change it. */
export type Files = Record<string, { readonly text: string; readonly mtimeMs?: number }>

/** The folder of the session `/p/s1.jsonl`, and in it the run `wf_1`'s own files. */
export const FOLDER = '/p/s1'
export const RUN = `${FOLDER}/subagents/workflows/wf_1`
export const JOURNAL = `${RUN}/journal.jsonl`
export const RECORD = `${FOLDER}/workflows/wf_1.json`

/** How Claude Code says that nothing is at `path`. */
export const missing = (path: string): Error => new Error(`${path} failed: ENOENT`)

/** The text of a file. Throws when there is none. */
export const textAt = (files: Files, path: string): string => {
  const file = files[path]
  if (file === undefined) throw missing(path)

  return file.text
}

const entry = (name: string, mtimeMs?: number): FsEntry => ({
  name,
  kind: mtimeMs === undefined ? 'dir' : 'file',
  size: 0,
  mtimeMs: mtimeMs ?? 0,
  isLink: false,
})

/** What a folder holds. Throws when there is no such folder. */
export const entriesIn = (files: Files, path: string): FsEntry[] => {
  const beneath = Object.entries(files)
    .filter(([name]) => name.startsWith(`${path}/`))
    .map(([name, { mtimeMs = 0 }]) => {
      const [first = '', ...rest] = name.slice(path.length + 1).split('/')

      return entry(first, rest.length === 0 ? mtimeMs : undefined)
    })
  if (beneath.length === 0) throw missing(path)

  return [...new Map(beneath.map(found => [found.name, found])).values()]
}

/** The files Claude Code saves for one agent in `folder`. */
export const saved = (folder: string, id: string, meta: object = {}, activeMs = 20): Files => ({
  [`${folder}/agent-${id}.jsonl`]: { text: '', mtimeMs: activeMs },
  [`${folder}/agent-${id}.meta.json`]: { text: JSON.stringify(meta), mtimeMs: 10 },
})

/** The journal of the run `wf_1`. */
export const journal = (
  ...lines: readonly (readonly [type: string, agentId?: string])[]
): Files => ({
  [JOURNAL]: {
    text: lines.map(([type, agentId]) => `${JSON.stringify({ type, agentId })}\n`).join(''),
  },
})
