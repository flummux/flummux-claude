import type { AgentInfo, AgentStatus, FsEntry } from 'claude-code'
import { isRecord, parsed } from './result'
import { lineReader, type ReadBytes } from './transcript'

/** Where an agent stands. */
export type AgentState = 'running' | 'finished' | 'failed' | 'stopped'

/** What Claude Code saved about an agent. */
type Saved = {
  readonly id: string
  /** The description it was started with, or its id without one. */
  readonly label: string
  readonly type: string
  /** Its transcript. */
  readonly path: string
  /** The workflow run it belongs to. An ordinary subagent has none. */
  readonly run?: string
  /** Whether the person stopped it. Saved for an ordinary subagent only. */
  readonly isStopped: boolean
  readonly startedMs: number
  readonly activeMs: number
}

/** An agent of the session, and where it stood when the agents were listed. */
export type SessionAgent = Saved & { readonly state: AgentState }

/** What the mod reads to learn of a session's agents. */
export type Source = {
  /** The session's folder: its transcript's path without `.jsonl`. */
  readonly folder: string
  readonly list: (path: string) => Promise<readonly FsEntry[]>
  readonly read: (path: string) => Promise<string>
  readonly bytes: (path: string) => ReadBytes
  /** The agents Claude Code still keeps, which a workflow's are never among. */
  readonly kept: () => Promise<readonly Pick<AgentInfo, 'id' | 'status'>[]>
}

type StateOf = (agent: Saved) => AgentState

const KEPT: Readonly<Record<AgentStatus, AgentState>> = {
  pending: 'running',
  running: 'running',
  waiting: 'running',
  idle: 'running',
  completed: 'finished',
  failed: 'failed',
  killed: 'stopped',
}

/** What a folder holds: nothing when there is no such folder. */
const entriesOf = async (source: Source, path: string): Promise<readonly FsEntry[]> => {
  try {
    return await source.list(path)
  } catch (error) {
    if (error instanceof Error && error.message.endsWith(' failed: ENOENT')) return []
    throw error
  }
}

const keptStates = (source: Source) => async (): Promise<StateOf> => {
  const statuses = new Map((await source.kept()).map(({ id, status }) => [id, status]))

  return ({ id, isStopped }) => {
    const status = statuses.get(id)

    return status !== undefined ? KEPT[status] : isStopped ? 'stopped' : 'finished'
  }
}

/** How each line of a run's journal leaves the agent it names. */
const JOURNAL: ReadonlyMap<unknown, AgentState> = new Map([
  ['started', 'running'],
  ['result', 'finished'],
  ['failed', 'failed'],
] as const)

const runStates = (source: Source, run: string): (() => Promise<StateOf>) => {
  const next = lineReader(source.bytes(`${source.folder}/subagents/workflows/${run}/journal.jsonl`))
  const states = new Map<unknown, AgentState>()

  const readOn = async (): Promise<void> => {
    for (;;) {
      const { lines, isAtEnd } = await next()
      for (const line of lines.map(parsed)) {
        const state = isRecord(line) ? JOURNAL.get(line['type']) : undefined
        if (isRecord(line) && state !== undefined) states.set(line['agentId'], state)
      }
      if (isAtEnd) return
    }
  }

  return async () => {
    // The record is looked for first: an agent's last line is in the journal
    // before the run's record is saved, so none that ended passes for stopped.
    const records = await entriesOf(source, `${source.folder}/workflows`)
    const savedMs = records.find(({ name }) => name === `${run}.json`)?.mtimeMs
    try {
      await readOn()
    } catch {
      // What was read before still stands, and the record tells the rest.
    }

    return ({ id, startedMs }) => {
      const state = states.get(id) ?? 'running'

      return state === 'running' && savedMs !== undefined && savedMs > startedMs ? 'stopped' : state
    }
  }
}

/**
 * Where the agents of a workflow's run stand, or without one the session's
 * ordinary subagents. Each call looks again, and reads only what the run's
 * journal got since the call before.
 */
export const statesIn = (source: Source, run?: string): (() => Promise<StateOf>) =>
  run === undefined ? keptStates(source) : runStates(source, run)

const stringOr = (value: unknown, otherwise: string): string =>
  typeof value === 'string' && value !== '' ? value : otherwise

const TRANSCRIPT = /^agent-(.+)\.jsonl$/

/** The agents saved in one folder, and where each stands. */
const agentsIn = async (
  source: Source,
  folder: string,
  run?: string,
): Promise<readonly SessionAgent[]> => {
  const entries = await entriesOf(source, folder)
  const times = new Map(entries.map(({ name, mtimeMs }) => [name, mtimeMs]))

  const savedAs = async (id: string, activeMs: number): Promise<Saved> => {
    const name = `agent-${id}.meta.json`
    const startedMs = times.get(name)
    const meta =
      startedMs === undefined
        ? undefined
        : parsed(await source.read(`${folder}/${name}`).catch(() => ''))
    const { description, agentType, stoppedByUser } = isRecord(meta) ? meta : {}

    return {
      id,
      label: stringOr(description, id),
      type: stringOr(agentType, 'agent'),
      path: `${folder}/agent-${id}.jsonl`,
      ...(run === undefined ? {} : { run }),
      isStopped: stoppedByUser === true,
      startedMs: startedMs ?? activeMs,
      activeMs,
    }
  }

  const agents = await Promise.all(
    entries.flatMap(({ name, mtimeMs }) => {
      const id = TRANSCRIPT.exec(name)?.[1]

      return id === undefined ? [] : [savedAs(id, mtimeMs)]
    }),
  )
  const stateOf = await statesIn(source, run)()

  return agents.map(agent => ({ ...agent, state: stateOf(agent) }))
}

/**
 * The agents saved for the session, a workflow's and ordinary subagents: those
 * that run first, then the one that wrote last.
 */
export const sessionAgents = async (source: Source): Promise<readonly SessionAgent[]> => {
  const folder = `${source.folder}/subagents`
  const runs = (await entriesOf(source, `${folder}/workflows`)).filter(({ kind }) => kind === 'dir')
  const groups = await Promise.all([
    agentsIn(source, folder),
    ...runs.map(async ({ name }) => agentsIn(source, `${folder}/workflows/${name}`, name)),
  ])
  const latestFirst = groups.flat().toSorted((a, b) => b.activeMs - a.activeMs)

  return [
    ...latestFirst.filter(({ state }) => state === 'running'),
    ...latestFirst.filter(({ state }) => state !== 'running'),
  ]
}
