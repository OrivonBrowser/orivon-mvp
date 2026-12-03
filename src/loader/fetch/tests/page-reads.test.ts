import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAGE_QUIET_MS, PageReads } from '../page-reads.js'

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
