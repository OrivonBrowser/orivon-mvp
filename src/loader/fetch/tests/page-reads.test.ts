import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_FIRST_READ_MS, PAGE_QUIET_MS, PageReads } from '../page-reads.js'

describe('PageReads.quiet', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  function watched (): { reads: PageReads, quiet: () => boolean } {
    const reads = new PageReads()
    let settled = false
    void reads.quiet.then(() => { settled = true })
    return { reads, quiet: () => settled }
  }

  function pending (): { read: () => Promise<void>, answer: () => void } {
    let answer = (): void => {}
    const done = new Promise<void>((resolve) => { answer = resolve })
    return { read: async () => { await done }, answer: () => { answer() } }
  }

  it('never settles for an app no page has read', async () => {
    const { quiet } = watched()
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS * 10)
    expect(quiet()).toBe(false)
  })

  it('settles once every read is answered and none follows for the quiet time', async () => {
    const { reads, quiet } = watched()
    const first = pending()
    const second = pending()
    const both = [reads.during(first.read), reads.during(second.read)]
    first.answer()
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS * 2)
    expect(quiet()).toBe(false)
    second.answer()
    await Promise.all(both)
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS - 1)
    expect(quiet()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(quiet()).toBe(true)
  })

  it('starts the quiet time again for a read made within it', async () => {
    const { reads, quiet } = watched()
    await reads.during(async () => {})
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS - 1)
    await reads.during(async () => {})
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS - 1)
    expect(quiet()).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    expect(quiet()).toBe(true)
  })

  it('counts a read that failed as answered, and hands its failure on', async () => {
    const { reads, quiet } = watched()
    await expect(reads.during(async () => { throw new Error('refused') })).rejects.toThrow('refused')
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS)
    expect(quiet()).toBe(true)
  })
})

describe('PageReads.begun and PageReads.over', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  it('settles with the first read a page begins, before it is answered', async () => {
    const reads = new PageReads()
    let begun = false
    void reads.begun.then(() => { begun = true })
    await vi.advanceTimersByTimeAsync(PAGE_QUIET_MS * 10)
    expect(begun).toBe(false)
    let answer = (): void => {}
    const held = reads.during(async () => { await new Promise<void>((resolve) => { answer = resolve }) })
    await vi.advanceTimersByTimeAsync(0)
    expect(begun).toBe(true)
    answer()
    await held
  })

  it('settles both, with no read made, once the pages are over', async () => {
    const reads = new PageReads()
    let begun = false
    let quiet = false
    void reads.begun.then(() => { begun = true })
    void reads.quiet.then(() => { quiet = true })
    reads.over()
    await vi.advanceTimersByTimeAsync(0)
    expect([begun, quiet]).toEqual([true, true])
  })
})

describe('PageReads.began', () => {
  beforeEach(() => { vi.useFakeTimers() })
  afterEach(() => { vi.useRealTimers() })

  /** Whether `reads.began(signal, within)` has resolved after the time that has passed since it was called. */
  function watched (reads: PageReads, signal?: AbortSignal, within?: number): () => boolean {
    let resolved = false
    void reads.began(signal, within).then(() => { resolved = true })
    return () => resolved
  }

  it('waits for the first read of the page', async () => {
    const reads = new PageReads()
    const resolved = watched(reads)
    await vi.advanceTimersByTimeAsync(PAGE_FIRST_READ_MS - 1)
    expect(resolved()).toBe(false)
    void reads.during(async () => {})
    await vi.advanceTimersByTimeAsync(0)
    expect(resolved()).toBe(true)
  })

  it('stops waiting when the pages are over, the caller leaves, or the page does not come within the time', async () => {
    const over = new PageReads()
    const overResolved = watched(over)
    over.over()
    const left = new AbortController()
    const leftResolved = watched(new PageReads(), left.signal)
    left.abort()
    const late = watched(new PageReads())
    await vi.advanceTimersByTimeAsync(PAGE_FIRST_READ_MS - 1)
    expect([overResolved(), leftResolved(), late()]).toEqual([true, true, false])
    await vi.advanceTimersByTimeAsync(1)
    expect(late()).toBe(true)
  })

  it('leaves no timer behind once it has resolved', async () => {
    const reads = new PageReads()
    reads.over()
    await reads.began(new AbortController().signal)
    expect(vi.getTimerCount()).toBe(0)
  })
})
