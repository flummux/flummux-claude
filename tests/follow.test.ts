import type { McpToolResult, On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'
import { opener, type World } from '../hooks/follow'
import { CHUNK } from '../hooks/transcript'

const AGENT = { id: 'a1', label: 'plan #9' }
const PIPE = '/tmp/flummux-agent.x/out'

const reply = (value: unknown, isError = false): McpToolResult => ({
  content: [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }],
  isError,
})

const says = (text: string): string =>
  `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text }] } })}\n`

const PROMPT = `${JSON.stringify({ type: 'user', message: { content: 'Do it' } })}\n`
const SHOWN_PROMPT = '=== Agent: plan #9\n\n=== Prompt\nDo it\n\n'

const refused = reply('pane.split denied: no', true)

type State = Awaited<ReturnType<World['state']>>

/** What an agent's pane is made of, with every effect recorded in order. */
const setup = (on: On) => {
  const clock = mock.clock(on)
  const done: string[] = []
  const writes: string[] = []
  const calls: (readonly [tool: string, args: unknown])[] = []
  const beneath = {
    text: PROMPT,
    state: 'running' as State,
    split: async (): Promise<McpToolResult> => Promise.resolve(reply({ pane: '%5' })),
    list: async (): Promise<McpToolResult> =>
      Promise.resolve(reply({ panes: [{ pane: '%5', dead: false }] })),
    /** What each of these rejects with, if anything. */
    failing: {} as Partial<
      Record<'read' | 'state' | 'makePipe' | 'openPipe' | 'removePipe' | 'write' | 'end', string>
    > & { close?: string },
  }
  const step = async (name: keyof typeof beneath.failing): Promise<void> => {
    done.push(name)
    const reason = beneath.failing[name]

    return reason === undefined ? Promise.resolve() : Promise.reject(new Error(reason))
  }
  const world: World = {
    call: async (tool, args) => {
      calls.push([tool, args])

      return tool === 'split-window' ? beneath.split() : beneath.list()
    },
    read: async offset => {
      await step('read')

      return new TextEncoder().encode(beneath.text).slice(offset, offset + CHUNK)
    },
    state: async () => {
      await step('state')

      return beneath.state
    },
    makePipe: async () => {
      await step('makePipe')

      return PIPE
    },
    removePipe: async () => step('removePipe'),
    openPipe: async () => {
      await step('openPipe')

      return {
        write: async text => {
          writes.push(text)
          await step('write')
        },
        end: async () => step('end'),
        close: async () => step('close'),
      }
    },
    sleep: async ms => {
      done.push('sleep')
      await clock.sleep(ms)
    },
  }
  const splits = (): number => calls.filter(([tool]) => tool === 'split-window').length

  return { clock, beneath, world, done, writes, calls, splits }
}

/** The pane's agent ends, and the pane is told all of it. */
const finish = async ({ clock, beneath }: ReturnType<typeof setup>): Promise<void> => {
  beneath.state = 'finished'
  await clock.advance(1000)
  await clock.advance(1000)
}

/**
 * The pane removes the pipe once it is open, prints to the normal screen, so
 * that flummux can scroll and search it, and stays when the output has ended.
 */
const PANE_SCRIPT = [
  'stty -echo 2>/dev/null',
  'exec <"$1" || exit 1',
  'rm -f "$1"',
  'rmdir "${1%/*}"',
  'cat',
  "printf '%s\\n' '=== No more output. Close this pane, or press Ctrl-C in it.'",
  'exec tail -f /dev/null',
].join('\n')

test("an agent opens beside Claude's pane, without the focus", async (_, on) => {
  const { world, calls } = setup(on)

  expect(await opener()(AGENT, world)).toBeUndefined()
  expect(calls).toEqual([
    [
      'split-window',
      {
        direction: 'horizontal',
        command: ['/bin/sh', '-c', PANE_SCRIPT, 'flummux-agent', PIPE],
      },
    ],
  ])
})

test('an agent is followed to its end', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  await opener()(AGENT, world)
  await clock.settle()
  expect(writes).toEqual([SHOWN_PROMPT])

  beneath.text += says('Looking')
  await clock.advance(1000)
  expect(writes.slice(1)).toEqual(['=== Claude\nLooking\n\n'])

  beneath.state = 'finished'
  await clock.advance(1000)
  beneath.text += says('Done')
  await clock.advance(1000)
  expect(writes.slice(2)).toEqual(['=== Claude\nDone\n\n', '=== The agent has ended: finished\n'])
  expect(done.at(-1)).toBe('end')
})

test('an agent that had already finished is shown whole', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  beneath.text += says('Done')
  beneath.state = 'finished'
  await opener()(AGENT, world)
  await clock.advance(1000)

  expect(writes).toEqual([
    `${SHOWN_PROMPT}=== Claude\nDone\n\n`,
    '=== The agent has ended: finished\n',
  ])
  expect(done.at(-1)).toBe('end')
})

test('an agent that is open is not opened twice', async (_, on) => {
  const { world, calls, splits } = setup(on)
  const open = opener()
  await open(AGENT, world)

  expect([await open(AGENT, world), await open(AGENT, world)]).toEqual([
    'plan #9 is already open, in flummux pane %5',
    'plan #9 is already open, in flummux pane %5',
  ])
  expect(calls.slice(1)).toEqual([
    ['list-panes', { all: true }],
    ['list-panes', { all: true }],
  ])
  expect(splits()).toBe(1)
})

test('an agent whose pane was closed is opened again', async (_, on) => {
  const { beneath, world, splits } = setup(on)
  const open = opener()
  await open(AGENT, world)

  beneath.list = async () => Promise.resolve(reply({ panes: [{ pane: '%1', dead: false }] }))
  expect(await open(AGENT, world)).toBeUndefined()
  expect(splits()).toBe(2)

  beneath.list = async () => Promise.resolve(reply({ panes: [{ pane: '%5', dead: true }] }))
  expect(await open(AGENT, world)).toBeUndefined()
  expect(splits()).toBe(3)
})

test('a pane flummux does not tell of is taken to be there', async (_, on) => {
  const { beneath, world, splits } = setup(on)
  const open = opener()
  await open(AGENT, world)
  const answers = [
    async () => Promise.resolve(reply('server.list denied: no', true)),
    async () => Promise.reject(new Error('gone')),
    async () => Promise.resolve(reply({})),
  ]

  for (const answer of answers) {
    beneath.list = answer
    expect(await open(AGENT, world)).toBe('plan #9 is already open, in flummux pane %5')
  }
  expect(splits()).toBe(1)
})

/** An answer of flummux's that waits until the test gives it. */
const later = () => {
  let give: (result: McpToolResult) => void = () => undefined
  const answer = new Promise<McpToolResult>(resolve => {
    give = resolve
  })

  return { answer: async () => answer, give }
}

test('a second pick while the first is being opened opens nothing', async (_, on) => {
  const { clock, beneath, world, splits } = setup(on)
  const { answer, give } = later()
  beneath.split = answer
  const open = opener()
  const first = open(AGENT, world)
  await clock.settle()

  expect(await open(AGENT, world)).toBe('plan #9 is being opened already')
  give(reply({ pane: '%5' }))
  expect(await first).toBeUndefined()
  expect(splits()).toBe(1)
})

test('a second pick while a known pane is looked for opens nothing', async (_, on) => {
  const { clock, beneath, world, splits } = setup(on)
  const open = opener()
  await open(AGENT, world)
  const { answer, give } = later()
  beneath.list = answer
  const second = open(AGENT, world)
  await clock.settle()

  expect(await open(AGENT, world)).toBe('plan #9 is being opened already')
  give(reply({ panes: [] }))
  expect(await second).toBeUndefined()
  expect(splits()).toBe(2)
})

const REFUSAL = 'could not open plan #9 in a pane: pane.split denied: no'

test('a refusal is told each time and leaves nothing behind', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  beneath.split = async () => Promise.resolve(refused)
  const open = opener()

  expect([await open(AGENT, world), await open(AGENT, world)]).toEqual([REFUSAL, REFUSAL])
  await clock.settle()
  expect(done.filter(name => name === 'close' || name === 'removePipe')).toEqual([
    'close',
    'removePipe',
    'close',
    'removePipe',
  ])
  expect(writes).toEqual([])
})

test('a pipe that cannot be made or opened opens no pane', async (_, on) => {
  const { beneath, world, done, splits } = setup(on)
  const open = opener()

  beneath.failing.makePipe = 'no mkfifo'
  expect(await open(AGENT, world)).toBe('could not open plan #9 in a pane: no mkfifo')
  expect(done).not.toContain('removePipe')

  beneath.failing = { openPipe: 'no cat' }
  expect(await open(AGENT, world)).toBe('could not open plan #9 in a pane: no cat')
  expect(done).toContain('removePipe')
  expect(splits()).toBe(0)

  beneath.failing = {}
  expect(await open(AGENT, world)).toBeUndefined()
  expect(splits()).toBe(1)
})

test('a pipe that cannot be removed does not hide the refusal', async (_, on) => {
  const { beneath, world, done } = setup(on)
  beneath.split = async () => Promise.resolve(refused)
  beneath.failing = { close: 'not closed', removePipe: 'not removed' }

  expect(await opener()(AGENT, world)).toBe(REFUSAL)
  expect(done.slice(-2)).toEqual(['close', 'removePipe'])
})

test('an answer that names no pane is a failure', async (_, on) => {
  const { beneath, world, done } = setup(on)
  beneath.split = async () => Promise.resolve(reply({}))

  expect(await opener()(AGENT, world)).toBe(
    'could not open plan #9 in a pane: flummux did not say which pane it made',
  )
  expect(done.slice(-2)).toEqual(['close', 'removePipe'])
})

test('an agent that cannot be read opens no pane', async (_, on) => {
  const { beneath, world, done, splits } = setup(on)
  const open = opener()

  beneath.failing.read = '/p/a.jsonl failed: ENOENT'
  expect(await open(AGENT, world)).toBe(
    'could not open plan #9 in a pane: /p/a.jsonl failed: ENOENT',
  )
  beneath.failing = {}
  beneath.text = '{"type":"attachment"}\n'
  expect(await open(AGENT, world)).toMatch(/: nothing the mod can read is saved for it\. /)
  expect(done).not.toContain('makePipe')
  expect(splits()).toBe(0)

  beneath.text += PROMPT
  expect(await open(AGENT, world)).toBeUndefined()
})

test('a first line longer than one read is waited for', async (_, on) => {
  const { clock, beneath, world, writes } = setup(on)
  beneath.text = says('a'.repeat(CHUNK))

  expect(await opener()(AGENT, world)).toBeUndefined()
  await clock.settle()
  expect(writes.join('')).toHaveLength(
    '=== Agent: plan #9\n\n=== Claude\n'.length + CHUNK + '\n\n'.length,
  )
})

test('a line that cannot be read later on is noted', async (_, on) => {
  const { clock, beneath, world, writes } = setup(on)
  await opener()(AGENT, world)
  await clock.settle()
  beneath.text += '{"type":"us\n'
  await clock.advance(1000)
  beneath.text += says('Still here')
  await clock.advance(1000)

  expect(writes.slice(1)).toEqual([
    '=== A saved line that this mod cannot read\n\n',
    '=== Claude\nStill here\n\n',
  ])
})

test('escape sequences do not reach the pane', async (_, on) => {
  const { world, beneath, writes, ...rest } = setup(on)
  beneath.text += says('\u001b]52;c;x\u0007 and \u001b[2J')
  await opener()({ id: 'a1', label: '\u001b]52;c;x\u0007 \u001b[2J' }, world)
  await finish({ world, beneath, writes, ...rest })

  expect(writes).toHaveLength(2)
  expect(writes.filter(text => /[^\P{Cc}\n\t]/u.test(text))).toEqual([])
})

test('a state that cannot be read does not end the following', async (_, on) => {
  const { clock, beneath, world, writes } = setup(on)
  beneath.failing.state = 'busy'
  await opener()(AGENT, world)
  await clock.advance(1000)
  expect(writes).toEqual([SHOWN_PROMPT])

  beneath.failing = {}
  beneath.state = 'finished'
  await clock.advance(1000)
  await clock.advance(1000)
  expect(writes.at(-1)).toBe('=== The agent has ended: finished\n')
})

test('a long transcript is sent in steps without a pause', async (_, on) => {
  const { clock, beneath, world, done } = setup(on)
  beneath.text += says('a'.repeat(1000)).repeat((2 * CHUNK) / 1000)
  await opener()(AGENT, world)
  await clock.settle()

  const beforeSleep = done.slice(0, done.indexOf('sleep'))
  expect(beforeSleep.filter(name => name === 'write').length).toBeGreaterThanOrEqual(3)
})

test('a text too long for one call is sent in pieces', async (_, on) => {
  const { clock, beneath, world, writes } = setup(on)
  const text = '\u{1F600}'.repeat(1.5 * CHUNK)
  beneath.text = says(text)
  await opener()(AGENT, world)
  await clock.settle()

  const bytes = writes.map(piece => new TextEncoder().encode(piece).length)
  expect(bytes.filter(length => length > 4 * CHUNK)).toEqual([])
  expect(writes.join('') === `=== Agent: plan #9\n\n=== Claude\n${text}\n\n`).toBe(true)
})

test('a closed pane ends the following', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  await opener()(AGENT, world)
  await clock.settle()
  beneath.failing = { write: 'exited', end: 'exited' }
  beneath.text += says('Looking')
  await clock.advance(1000)
  expect(done.slice(-2)).toEqual(['write', 'end'])

  beneath.text += says('Done')
  await clock.advance(5000)
  expect(done.slice(-2)).toEqual(['write', 'end'])
  expect(writes).toHaveLength(3)
})

test('a text that Claude Code refuses to pass on is noted in the pane', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  await opener()(AGENT, world)
  await clock.settle()
  beneath.failing.write = 'refused by \u001b[2Ja hook'
  beneath.text += says('Looking')
  await clock.advance(1000)

  expect(writes.slice(1)).toEqual([
    '=== Claude\nLooking\n\n',
    '\n=== could not show the rest: refused by \uFFFD[2Ja hook\n',
  ])
  expect(done.at(-1)).toBe('end')
})

test('a transcript that disappears is noted in the pane', async (_, on) => {
  const { clock, beneath, world, writes, done } = setup(on)
  await opener()(AGENT, world)
  await clock.settle()
  beneath.failing.read = '/p/a.jsonl failed: ENOENT'
  await clock.advance(1000)

  expect(writes.slice(1)).toEqual(['=== could not read on: /p/a.jsonl failed: ENOENT\n'])
  expect(done.at(-1)).toBe('end')
})
