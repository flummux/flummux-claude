import type { FsEntry } from 'claude-code'
import { expect, test } from 'claude-code/testing'
import { sessionAgents, statesIn, type Source } from '../hooks/agents'

type Kept = Awaited<ReturnType<Source['kept']>>

type Files = Record<string, { readonly text: string; readonly mtimeMs?: number }>

const FOLDER = '/p/s1'
const RUN = `${FOLDER}/subagents/workflows/wf_1`
const JOURNAL = `${RUN}/journal.jsonl`
const RECORD = `${FOLDER}/workflows/wf_1.json`

const missing = (path: string): Error => new Error(`${path} failed: ENOENT`)

const entry = (name: string, mtimeMs?: number): FsEntry => ({
  name,
  kind: mtimeMs === undefined ? 'dir' : 'file',
  size: 0,
  mtimeMs: mtimeMs ?? 0,
  isLink: false,
})

/** A session's folder that holds `files`, which a test may change, and the offsets read as bytes. */
const world = (files: Files, kept: Kept = []) => {
  const offsets: number[] = []
  const textAt = (path: string): string => {
    const file = files[path]
    if (file === undefined) throw missing(path)

    return file.text
  }
  const source: Source = {
    folder: FOLDER,
    list: async path => {
      const beneath = Object.entries(files)
        .filter(([name]) => name.startsWith(`${path}/`))
        .map(([name, { mtimeMs = 0 }]) => {
          const [first = '', ...rest] = name.slice(path.length + 1).split('/')

          return entry(first, rest.length === 0 ? mtimeMs : undefined)
        })
      if (beneath.length === 0) throw missing(path)

      return Promise.resolve([...new Map(beneath.map(found => [found.name, found])).values()])
    },
    read: async path => Promise.resolve(textAt(path)),
    bytes: path => async offset => {
      offsets.push(offset)

      return Promise.resolve(new TextEncoder().encode(textAt(path)).slice(offset))
    },
    kept: async () => Promise.resolve(kept),
  }

  return { source, offsets }
}

/** The files Claude Code saves for one agent in `folder`. */
const saved = (folder: string, id: string, meta: object = {}, activeMs = 20): Files => ({
  [`${folder}/agent-${id}.jsonl`]: { text: '', mtimeMs: activeMs },
  [`${folder}/agent-${id}.meta.json`]: { text: JSON.stringify(meta), mtimeMs: 10 },
})

const journal = (...lines: readonly (readonly [type: string, agentId?: string])[]): Files => ({
  [JOURNAL]: {
    text: lines.map(([type, agentId]) => `${JSON.stringify({ type, agentId })}\n`).join(''),
  },
})

const statesOf = async (files: Files, kept: Kept = []) =>
  (await sessionAgents(world(files, kept).source)).map(({ state }) => state)

test("a workflow's agent has its label and state", async () => {
  const { source } = world({
    ...saved(RUN, 'a1', { description: 'plan #9', agentType: 'workflow-subagent' }),
    ...journal(['launched'], ['started', 'a1']),
  })

  expect(await sessionAgents(source)).toEqual([
    {
      id: 'a1',
      label: 'plan #9',
      type: 'workflow-subagent',
      path: `${RUN}/agent-a1.jsonl`,
      run: 'wf_1',
      isStopped: false,
      startedMs: 10,
      activeMs: 20,
      state: 'running',
    },
  ])
})

test("the journal says how a workflow's agent ended", async () => {
  const agent = saved(RUN, 'a1')
  const states = await Promise.all([
    statesOf({ ...agent, ...journal(['started', 'a1'], ['result', 'a1']) }),
    statesOf({ ...agent, ...journal(['started', 'a1'], ['failed', 'a1']) }),
    statesOf({ ...agent, ...journal(['started', 'a1'], ['result', 'a1'], ['started', 'a1']) }),
  ])

  expect(states).toEqual([['finished'], ['failed'], ['running']])
})

test('an agent its run left unfinished is stopped', async () => {
  const files = { ...saved(RUN, 'a1'), ...journal(['started', 'a1']) }

  expect(await statesOf({ ...files, [RECORD]: { text: '{}', mtimeMs: 11 } })).toEqual(['stopped'])
  expect(await statesOf({ ...files, [RECORD]: { text: '{}', mtimeMs: 9 } })).toEqual(['running'])
})

test('a subagent has the state Claude Code gives it', async () => {
  const files = saved(`${FOLDER}/subagents`, 'b1')
  const statuses = [
    'pending',
    'running',
    'waiting',
    'idle',
    'completed',
    'failed',
    'killed',
  ] as const
  const states = await Promise.all(
    statuses.map(async status => statesOf(files, [{ id: 'b1', status }])),
  )

  expect(states.flat()).toEqual([
    'running',
    'running',
    'running',
    'running',
    'finished',
    'failed',
    'stopped',
  ])
  expect(await statesOf(files, [{ id: 'other', status: 'running' }])).toEqual(['finished'])
  expect(await statesOf(saved(`${FOLDER}/subagents`, 'b1', { stoppedByUser: true }))).toEqual([
    'stopped',
  ])
})

test('running agents come first, then the one that wrote last', async () => {
  const { source } = world(
    {
      ...saved(`${FOLDER}/subagents`, 'b1', {}, 90),
      ...saved(`${FOLDER}/subagents`, 'b2', {}, 30),
      ...saved(RUN, 'a1', {}, 40),
      ...saved(RUN, 'a2', {}, 80),
      ...journal(['started', 'a1'], ['started', 'a2'], ['result', 'a2']),
    },
    [{ id: 'b2', status: 'running' }],
  )

  expect((await sessionAgents(source)).map(({ id }) => id)).toEqual(['a1', 'b2', 'b1', 'a2'])
})

test('an agent without a readable description goes by its id', async () => {
  const folder = `${FOLDER}/subagents`
  const { source } = world({
    [`${folder}/agent-b1.jsonl`]: { text: '', mtimeMs: 7 },
    [`${folder}/agent-b2.jsonl`]: { text: '', mtimeMs: 6 },
    [`${folder}/agent-b2.meta.json`]: { text: '{"descr', mtimeMs: 5 },
  })

  expect(
    (await sessionAgents(source)).map(({ id, label, type, startedMs }) => ({
      id,
      label,
      type,
      startedMs,
    })),
  ).toEqual([
    { id: 'b1', label: 'b1', type: 'agent', startedMs: 7 },
    { id: 'b2', label: 'b2', type: 'agent', startedMs: 5 },
  ])
})

test('a session without agents has none', async () => {
  expect(await sessionAgents(world({}).source)).toEqual([])
})

test('a journal that cannot be read leaves its agents listed', async () => {
  const files = saved(RUN, 'a1')

  expect(await statesOf(files)).toEqual(['running'])
  expect(await statesOf({ ...files, [RECORD]: { text: '{}', mtimeMs: 11 } })).toEqual(['stopped'])
})

test('a later look reads only what the journal got since', async () => {
  const files = { ...saved(RUN, 'a1'), ...journal(['started', 'a1']) }
  const { source, offsets } = world(files)
  const [agent] = await sessionAgents(source)
  if (agent === undefined) throw new Error('no agent was found')
  const look = statesIn(source, 'wf_1')
  offsets.length = 0

  expect((await look())(agent)).toBe('running')
  const { length } = files[JOURNAL]?.text ?? ''
  Object.assign(files, journal(['started', 'a1'], ['result', 'a1']))
  expect((await look())(agent)).toBe('finished')
  expect(offsets).toEqual([0, length])
})

test('a later look that cannot read the journal keeps what it knew', async () => {
  const { source } = world({
    ...saved(RUN, 'a1'),
    ...journal(['started', 'a1'], ['result', 'a1']),
  })
  const [agent] = await sessionAgents(source)
  if (agent === undefined) throw new Error('no agent was found')
  let isGone = false
  const bytes: Source['bytes'] = path => async offset =>
    isGone ? Promise.reject(missing(path)) : source.bytes(path)(offset)
  const look = statesIn({ ...source, bytes }, 'wf_1')

  expect((await look())(agent)).toBe('finished')
  isGone = true
  expect((await look())(agent)).toBe('finished')
})

test('an agent that ends as its run does is not taken for stopped', async () => {
  const files = { ...saved(RUN, 'a1'), ...journal(['started', 'a1']) }
  const { source } = world(files)
  // The run ends between the two reads of a look, whichever comes first.
  const endRun = (): void => {
    Object.assign(files, journal(['started', 'a1'], ['result', 'a1']), {
      [RECORD]: { text: '{}', mtimeMs: 11 },
    })
  }
  const list: Source['list'] = async path => source.list(path).finally(endRun)
  const bytes: Source['bytes'] = path => async offset => source.bytes(path)(offset).finally(endRun)
  const [agent] = await sessionAgents(source)
  if (agent === undefined) throw new Error('no agent was found')

  expect((await statesIn({ ...source, list, bytes }, 'wf_1')())(agent)).toBe('finished')
})

test('a folder that cannot be read is an error', async () => {
  const { source } = world({})
  const list: Source['list'] = async path => Promise.reject(new Error(`${path} failed: EACCES`))

  let reason: unknown
  try {
    await sessionAgents({ ...source, list })
  } catch (error) {
    reason = error
  }
  expect(reason).toEqual(new Error('/p/s1/subagents failed: EACCES'))
})
