import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createListFetchHold } from '../list-fetch-hold.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

async function released (wait: Promise<void> | undefined): Promise<boolean> {
  let done = false
  void wait?.then(() => { done = true })
  await vi.advanceTimersByTimeAsync(0)
  return done
}

describe('createListFetchHold', () => {
  it('holds a fetch until a first page is whole, and nothing after', async () => {
    const hold = createListFetchHold(100)
    const wait = hold.wait()
    expect(await released(wait)).toBe(false)
    hold.pageWhole()
    expect(await released(wait)).toBe(true)
    expect(hold.wait()).toBeUndefined()
  })

  it('releases at the limit, counted from the first fetch that waits', async () => {
    const hold = createListFetchHold(100)
    await vi.advanceTimersByTimeAsync(1_000)
    const wait = hold.wait()
    await vi.advanceTimersByTimeAsync(99)
    expect(await released(wait)).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(await released(wait)).toBe(true)
    expect(hold.wait()).toBeUndefined()
  })

  it('holds nothing when a page was whole before any fetch', () => {
    const hold = createListFetchHold(100)
    hold.pageWhole()
    expect(hold.wait()).toBeUndefined()
  })
})
