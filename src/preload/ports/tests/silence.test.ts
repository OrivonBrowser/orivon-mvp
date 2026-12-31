// A port that owes an answer and says nothing is dead only while the browser answers other things.
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { watchSilence } from '../silence.js'

const MS = 1_000

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** A browser that answers when it is told to: every question asked so far, oldest first. */
function busyBrowser (): { asked: Array<() => void>, browserAnswers: () => Promise<void> } {
  const asked: Array<() => void> = []
  return { asked, browserAnswers: async () => { await new Promise<void>((resolve) => { asked.push(resolve) }) } }
}
const settled = async (): Promise<void> => { await vi.advanceTimersByTimeAsync(0) }

it('waits for as long as the browser answers nothing at all, and goes on once the port speaks', async () => {
  const onDead = vi.fn()
  const { asked, browserAnswers } = busyBrowser()
  const watch = watchSilence({ ms: MS, browserAnswers, onDead })
  watch.restart()
  await vi.advanceTimersByTimeAsync(60 * MS)
  expect(asked.length).toBeGreaterThan(1)
  // It comes back: every question it was asked meanwhile is answered at once, and then the port says something.
  for (const answer of asked) answer()
  await settled()
  expect(onDead).not.toHaveBeenCalled()
  watch.stop()
  await vi.advanceTimersByTimeAsync(10 * MS)
  expect(onDead).not.toHaveBeenCalled()
  expect(watch.running()).toBe(false)
})

it('is dead once the browser has answered twice with nothing from the port, once', async () => {
  const onDead = vi.fn()
  const watch = watchSilence({ ms: MS, browserAnswers: async () => {}, onDead })
  watch.restart()
  await vi.advanceTimersByTimeAsync(2 * MS - 1)
  expect(onDead).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(1)
  expect(onDead).toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(10 * MS)
  expect(onDead).toHaveBeenCalledTimes(1)
  expect(watch.running()).toBe(false)
})

it('takes a refused question for an answer, and starts anew at each word of the port', async () => {
  const onDead = vi.fn()
  const watch = watchSilence({ ms: MS, browserAnswers: async () => { throw new Error('no handler') }, onDead })
  watch.restart()
  await vi.advanceTimersByTimeAsync(1.5 * MS)
  watch.restart()
  await vi.advanceTimersByTimeAsync(1.5 * MS)
  expect(onDead).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(0.5 * MS)
  expect(onDead).toHaveBeenCalledTimes(1)
})

it('needs one silence alone where there is nobody to ask', async () => {
  const onDead = vi.fn()
  watchSilence({ ms: MS, onDead }).restart()
  await vi.advanceTimersByTimeAsync(MS)
  expect(onDead).toHaveBeenCalledTimes(1)
})
