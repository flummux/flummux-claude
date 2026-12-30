import type { McpToolResult, On } from 'claude-code'
import { expect, mock, test, type Engine } from 'claude-code/testing'
import { PANE_VISIBLE, START_INPUT, commands, connected } from './support'

const QUESTION = {
  question: 'Which colour?',
  header: 'Colour',
  multiSelect: false,
  options: [
    { label: 'Red', description: 'Warm' },
    { label: 'Blue', description: 'Cool' },
  ],
}

const DIALOG = { result: { questions: [QUESTION], answers: { 'Which colour?': 'Red' } } }

/** How long the person takes to answer Claude's dialog, on the mocked clock. */
const DIALOG_MS = 1000

type DialogReply = typeof DIALOG | { deny: string }
type BoxReply = { value: McpToolResult } | { deny: string }

const said = (text: string, isError = false): BoxReply => ({
  value: { content: [{ type: 'text', text }], isError },
})

const BLUE = said(JSON.stringify({ result: 'answered', chosen: [1], text: null }))
const PENDING = said(JSON.stringify({ result: 'pending' }))
const DISMISSED = said(JSON.stringify({ result: 'unanswered', reason: 'dismissed' }))

type World = {
  readonly dialog?: DialogReply
  /** What flummux's box answers. Left out, it stays open. */
  readonly box?: BoxReply
  /** What flummux says when the mod waits on for a pending question. */
  readonly waited?: BoxReply
  readonly env?: Readonly<Record<string, string>>
  /** Reads the project's folder. */
  readonly root?: () => string
}

/** Claude's dialog and flummux beneath the mod, recording what reaches them. */
const world = (
  on: On,
  {
    dialog = DIALOG,
    box,
    waited = said('{}'),
    env = { FLUMMUX_PANE: '%3' },
    root = () => '/work/flummux-claude',
  }: World = {},
) => {
  const clock = mock.clock(on)
  mock.env(on, env)
  const dialogs: string[] = []
  const calls: unknown[] = []
  const titles: unknown[] = []
  const toasts: string[] = []
  on('session.root', () => ({ value: root() }))
  on('tool.call', { tool: 'AskUserQuestion' }, async (_, e) => {
    dialogs.push(e.tool_use_id)
    await clock.sleep(DIALOG_MS)

    return dialog
  })
  on('mcp.call', async (_, e) => {
    if (e.tool === 'report-state') return said('{}')
    calls.push([e.server, e.tool, e.args['id']])
    if (e.tool === 'await-prompt') return waited
    if (e.tool !== 'prompt-user') return said('{}')
    titles.push(e.args['title'])

    return box ?? new Promise<BoxReply>(() => undefined)
  })
  on('ui.toast', (_, e) => {
    toasts.push(e.text)

    return { value: undefined }
  })

  return { clock, dialogs, calls, titles, toasts }
}

const ask = async ($: Engine, question = QUESTION, id = 'q') =>
  $.tool.call({ tool: 'AskUserQuestion', tool_use_id: id, questions: [question] })

/** Asks and lets flummux do all it will before the person answers the dialog. */
const askInDialog = async (
  $: Engine,
  { clock }: ReturnType<typeof world>,
  question = QUESTION,
  id = 'q',
) => {
  const asking = ask($, question, id)
  await clock.settle()
  await clock.advance(DIALOG_MS)
  const answer = await asking
  await clock.settle()

  return answer
}

const SERVER = 'plugin:flummux:flummux'
const ASKED = [SERVER, 'prompt-user', 'q:0']
const WAITED = [SERVER, 'await-prompt', 'q:0']
const WITHDRAWN = [SERVER, 'withdraw-prompt', 'q:0']

test('the box answers first', async ($, on) => {
  const { clock, dialogs, calls } = world(on, { box: BLUE })
  connected(on)
  await $.session.start(START_INPUT)
  const answer = await ask($)
  await clock.settle()

  expect(answer.result).toEqual({
    questions: [QUESTION],
    answers: { 'Which colour?': 'Blue' },
  })
  expect(dialogs).toEqual(['q'])
  expect(calls).toEqual([ASKED])
})

test('a question that was pending is still answered from the box', async ($, on) => {
  const { calls } = world(on, { box: PENDING, waited: BLUE })
  connected(on)
  await $.session.start(START_INPUT)

  expect((await ask($)).result).toMatchObject({ answers: { 'Which colour?': 'Blue' } })
  expect(calls).toEqual([ASKED, WAITED])
})

test('the box names the project', async ($, on) => {
  const { titles } = world(on, { box: BLUE })
  connected(on)
  await $.session.start(START_INPUT)
  await ask($)

  expect(titles).toEqual(['flummux-claude · Colour'])
})

test('a project that cannot be read leaves the title as it was', async ($, on) => {
  const { titles } = world(on, {
    box: BLUE,
    root: () => {
      throw new Error('no root')
    },
  })
  connected(on)
  await $.session.start(START_INPUT)

  expect((await ask($)).result).toMatchObject({ answers: { 'Which colour?': 'Blue' } })
  expect(titles).toEqual(['Colour'])
})

test('an answer from the box keeps fields the types do not list', async ($, on) => {
  world(on, { box: BLUE })
  connected(on)
  await $.session.start(START_INPUT)
  const question = {
    ...QUESTION,
    note: 'kept',
    options: QUESTION.options.map(option => ({ ...option, tag: option.label })),
  }

  expect((await ask($, question)).result).toEqual({
    questions: [question],
    answers: { 'Which colour?': 'Blue' },
  })
})

test('the dialog answers first', async ($, on) => {
  const beneath = world(on)
  connected(on)
  await $.session.start(START_INPUT)

  expect(await askInDialog($, beneath)).toMatchObject(DIALOG)
  expect(beneath.calls).toEqual([ASKED, WITHDRAWN])
})

/** Asks where flummux gives no answer: the dialog does, and nothing is withdrawn or told. */
const expectLeftInDialog = async (
  $: Engine,
  on: On,
  replies: World,
  calls: readonly unknown[],
): Promise<void> => {
  const beneath = world(on, replies)
  connected(on)
  await $.session.start(START_INPUT)

  expect(await askInDialog($, beneath)).toMatchObject(DIALOG)
  expect(beneath.dialogs).toEqual(['q'])
  expect(beneath.calls).toEqual(calls)
  expect(beneath.toasts).toEqual([])
}

test('a dismissed box leaves the dialog open', async ($, on) => {
  await expectLeftInDialog($, on, { box: DISMISSED }, [ASKED])
})

test("a question asked while Claude's pane is visible stays in the dialog", async ($, on) => {
  await expectLeftInDialog($, on, { box: said(PANE_VISIBLE) }, [ASKED])
})

test("a waiting question stays in the dialog once Claude's pane is visible", async ($, on) => {
  const replies = { box: PENDING, waited: said(PANE_VISIBLE) }
  await expectLeftInDialog($, on, replies, [ASKED, WAITED])
})

test('a refused dialog is returned as it is', async ($, on) => {
  const beneath = world(on, { dialog: { deny: 'no' } })
  connected(on)
  await $.session.start(START_INPUT)

  expect((await askInDialog($, beneath)).deny).toBe('no')
  expect(beneath.calls).toEqual([ASKED, WITHDRAWN])
})

test('a policy refusal is toasted once a session', async ($, on) => {
  const beneath = world(on, { box: said('client.prompt denied: no', true) })
  connected(on)
  await $.session.start(START_INPUT)

  expect(await askInDialog($, beneath, QUESTION, 'a')).toMatchObject(DIALOG)
  expect(await askInDialog($, beneath, QUESTION, 'b')).toMatchObject(DIALOG)
  expect(beneath.calls).toEqual([
    [SERVER, 'prompt-user', 'a:0'],
    [SERVER, 'prompt-user', 'b:0'],
  ])
  expect(beneath.toasts).toEqual([
    "flummux did not show Claude's question: client.prompt denied: no",
  ])
})

test('an old flummux changes nothing', async ($, on) => {
  const beneath = world(on, { box: { deny: 'unknown tool' } })
  connected(on)
  await $.session.start(START_INPUT)

  expect(await askInDialog($, beneath)).toMatchObject(DIALOG)
  expect(beneath.toasts).toEqual([])
})

/** Asks once where no box may show: the dialog answers and flummux hears nothing. */
const expectNoBox = async (
  $: Engine,
  beneath: ReturnType<typeof world>,
  question = QUESTION,
): Promise<void> => {
  expect(await askInDialog($, beneath, question)).toMatchObject(DIALOG)
  expect(beneath.dialogs).toEqual(['q'])
  expect(beneath.calls).toEqual([])
}

test('a bridge that is down changes nothing', async ($, on) => {
  const beneath = world(on)
  commands(on)
  on('mcp.connect', () => ({
    value: { isConnected: false, reason: 'disabled', message: 'turned off' },
  }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START_INPUT)

  await expectNoBox($, beneath)
  expect(beneath.toasts).toEqual([])
})

test('the dialog opens while flummux is still connecting', async ($, on) => {
  const beneath = world(on)
  on('mcp.connect', async () => new Promise<never>(() => undefined))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START_INPUT)

  await expectNoBox($, beneath)
})

test('a connection that fails is told at the session start only', async ($, on) => {
  const beneath = world(on)
  commands(on)
  on('mcp.connect', () => ({ deny: 'not here' }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start(START_INPUT)
  await beneath.clock.settle()
  const told = [...beneath.toasts]

  await expectNoBox($, beneath)
  expect(told).toHaveLength(1)
  expect(beneath.toasts).toEqual(told)
})

test('a session outside a flummux pane shows no box', async ($, on) => {
  const beneath = world(on, { env: {} })
  connected(on)
  await $.session.start(START_INPUT)

  await expectNoBox($, beneath)
})

test('a headless session shows no box', async ($, on) => {
  const beneath = world(on)
  connected(on)
  await $.session.start({ ...START_INPUT, surface: null, isInteractive: false })

  await expectNoBox($, beneath)
})

test('a question with a preview shows no box', async ($, on) => {
  const beneath = world(on)
  connected(on)
  await $.session.start(START_INPUT)
  const options = QUESTION.options.map(option => ({ ...option, preview: 'x' })).slice(0, 1)

  await expectNoBox($, beneath, {
    ...QUESTION,
    options: [...options, ...QUESTION.options.slice(1)],
  })
})

test('a denied question shows no box', async ($, on) => {
  const beneath = world(on, { box: BLUE })
  connected(on)
  on('tool.check', () => ({ decision: 'deny', reason: 'not now' }))
  await $.session.start(START_INPUT)

  expect(await askInDialog($, beneath)).toMatchObject({ isError: true, text: 'not now' })
  expect(beneath.calls).toEqual([])
})

test('a question gets a box on the usual verdict, ask', async ($, on) => {
  const beneath = world(on, { box: BLUE })
  connected(on)
  on('tool.check', () => ({ decision: 'ask', reason: 'Answer questions?' }))
  // Stands in for the person: without it the kit refuses an `ask` at once.
  on('classic.PermissionRequest', () => ({ decision: { behavior: 'allow' } }))
  await $.session.start(START_INPUT)

  expect((await ask($)).result).toMatchObject({ answers: { 'Which colour?': 'Blue' } })
  expect(beneath.calls).toEqual([ASKED])
})

test('the box waits for the verdict', async ($, on) => {
  const beneath = world(on, { box: BLUE })
  connected(on)
  let release: () => void = () => undefined
  const released = new Promise<void>(resolve => {
    release = resolve
  })
  on('tool.check', async () => {
    await released

    return { decision: 'allow' }
  })
  await $.session.start(START_INPUT)
  const asking = ask($)
  await beneath.clock.settle()
  expect(beneath.calls).toEqual([])

  release()
  expect((await asking).result).toMatchObject({ answers: { 'Which colour?': 'Blue' } })
  expect(beneath.calls).toEqual([ASKED])
})

test('the verdict is passed on unchanged', async ($, on) => {
  const verdict = { decision: 'ask', reason: 'a rule says so', rule: 'AskUserQuestion' } as const
  on('tool.check', () => verdict)

  expect(await $.tool.check({ tool: 'AskUserQuestion', input: {} })).toEqual(verdict)
})
