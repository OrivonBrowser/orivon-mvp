import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createFirstPageHold } from '../first-page-hold.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

const make = (): { hold: ReturnType<typeof createFirstPageHold>, warned: string[] } => {
  const warned: string[] = []
  return { hold: createFirstPageHold({ limitMs: 100, warn: (message) => { warned.push(message) } }), warned }
}

async function released (wait: Promise<void> | undefined): Promise<boolean> {
  let done = false
  void wait?.then(() => { done = true })
  await vi.advanceTimersByTimeAsync(0)
  return done
}

describe('createFirstPageHold', () => {
  it('holds nothing when no blocker is expected', () => {
    expect(make().hold.wait()).toBeUndefined()
  })

  it('releases when the expected extension registers its event, and holds nothing after', async () => {
    const { hold, warned } = make()
    hold.expect('/blocker', 'onResponseStarted')
    const wait = hold.wait()
    hold.loaded('/blocker', 'abc')
    hold.listening('abc', 'onBeforeRequest')
    hold.listening('other', 'onResponseStarted')
    expect(await released(wait)).toBe(false)
    hold.listening('abc', 'onResponseStarted')
    expect(await released(wait)).toBe(true)
    expect(hold.wait()).toBeUndefined()
    await vi.advanceTimersByTimeAsync(200)
    expect(warned).toEqual([])
  })

  it('releases at the limit, counted from the first request that waits, and says so', async () => {
    const { hold, warned } = make()
    hold.expect('/blocker', 'onResponseStarted')
    await vi.advanceTimersByTimeAsync(1_000)
    const wait = hold.wait()
    await vi.advanceTimersByTimeAsync(99)
    expect(await released(wait)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await released(wait)).toBe(true)
    expect(warned).toHaveLength(1)
    expect(hold.wait()).toBeUndefined()
  })

  it('releases when the extension never loaded, and waits on for one that did', async () => {
    const never = make().hold
    never.expect('/blocker', 'onResponseStarted')
    const wait = never.wait()
    never.loadingEnded()
    expect(await released(wait)).toBe(true)

    const reloading = make().hold
    reloading.expect('/blocker', 'onResponseStarted')
    reloading.loaded('/blocker', 'abc')
    const kept = reloading.wait()
    reloading.loadingEnded()
    reloading.loaded('/blocker', 'abc')
    expect(await released(kept)).toBe(false)
  })
})
