import { expect, test } from 'claude-code/testing'
import { closingWith } from '../hooks/closing'

test('a parent that is already aborted gives an aborted signal', () => {
  expect(closingWith(AbortSignal.abort()).signal.aborted).toBe(true)
})

test('a parent that aborts later aborts the signal', () => {
  const parent = new AbortController()
  const { signal } = closingWith(parent.signal)
  expect(signal.aborted).toBe(false)
  parent.abort()
  expect(signal.aborted).toBe(true)
})

test('closing aborts the signal and not the parent', () => {
  const parent = new AbortController()
  const { signal, close } = closingWith(parent.signal)
  close()
  expect(signal.aborted).toBe(true)
  expect(parent.signal.aborted).toBe(false)
})

/** A parent signal that counts the listeners it holds. */
const counted = () => {
  const parent = new AbortController()
  const { signal } = parent
  const held = new Set<unknown>()
  const add = signal.addEventListener.bind(signal)
  const remove = signal.removeEventListener.bind(signal)
  signal.addEventListener = (...args: Parameters<typeof add>) => {
    held.add(args[1])
    add(...args)
  }
  signal.removeEventListener = (...args: Parameters<typeof remove>) => {
    held.delete(args[1])
    remove(...args)
  }

  return { parent, held }
}

test('the parent is let go of once closed or aborted', () => {
  const closed = counted()
  const { close } = closingWith(closed.parent.signal)
  expect(closed.held.size).toBe(1)
  close()
  expect(closed.held.size).toBe(0)

  const aborted = counted()
  closingWith(aborted.parent.signal)
  aborted.parent.abort()
  expect(aborted.held.size).toBe(0)
})
