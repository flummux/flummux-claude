import { expect, mock, test } from 'claude-code/testing'
import { verdicts } from '../hooks/verdict'

type Clock = ReturnType<typeof mock.clock>

/** What a call has heard once everything told so far has reached it. */
const heardBy = async (clock: Clock, verdict: Promise<boolean>): Promise<boolean | 'nothing'> => {
  await clock.settle()

  return Promise.race([verdict, Promise.resolve('nothing' as const)])
}

test("a call hears its own verdict and not another's", async (_, on) => {
  const clock = mock.clock(on)
  const { expect: waitFor, tell } = verdicts()
  const [a, b] = [waitFor('a'), waitFor('b')]
  tell('a', true)
  expect(await heardBy(clock, a)).toBe(true)
  expect(await heardBy(clock, b)).toBe('nothing')
  tell('b', false)
  expect(await heardBy(clock, a)).toBe(true)
  expect(await heardBy(clock, b)).toBe(false)
})

test('a verdict for an unknown or missing id is ignored', async (_, on) => {
  const clock = mock.clock(on)
  const { expect: waitFor, tell } = verdicts()
  const a = waitFor('a')
  tell('b', true)
  tell(undefined, true)
  expect(await heardBy(clock, a)).toBe('nothing')
  expect(await heardBy(clock, waitFor('b'))).toBe('nothing')
})

test('a forgotten call hears nothing', async (_, on) => {
  const clock = mock.clock(on)
  const { expect: waitFor, tell, forget } = verdicts()
  const first = waitFor('a')
  forget('a')
  tell('a', true)
  const second = waitFor('a')
  expect(await heardBy(clock, first)).toBe('nothing')
  expect(await heardBy(clock, second)).toBe('nothing')
  tell('a', true)
  expect(await heardBy(clock, first)).toBe('nothing')
  expect(await heardBy(clock, second)).toBe(true)
})
