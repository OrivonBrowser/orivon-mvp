// A time limit counts the time main could answer: a stall of main is not charged to what was waited for.

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { awakeTimer } from '../awake-timer.js'
import { withinAwake } from '../within.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

/** The clock moves on by `ms` with no timer run meanwhile, as when main is stalled. */
const stall = (ms: number): void => { vi.setSystemTime(Date.now() + ms) }

describe('a limit that counts answering time', () => {
  it('expires once that time has passed', async () => {
    const expired = vi.fn()
    awakeTimer(3_000, expired)
    await vi.advanceTimersByTimeAsync(2_750)
    expect(expired).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(250)
    expect(expired).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is not used up by a stall longer than itself', async () => {
    const expired = vi.fn()
    awakeTimer(3_000, expired)
    stall(9_000)
    await vi.advanceTimersByTimeAsync(2_500)
    expect(expired).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(expired).toHaveBeenCalledTimes(1)
  })

  it('lets work that ends after a stall end', async () => {
    let finish: (value: string) => void = () => {}
    const work = withinAwake(new Promise<string>((resolve) => { finish = resolve }), 3_000)
    stall(9_000)
    await vi.advanceTimersByTimeAsync(250)
    finish('read')
    await expect(work).resolves.toBe('read')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('cancels', async () => {
    const expired = vi.fn()
    awakeTimer(1_000, expired)()
    await vi.advanceTimersByTimeAsync(5_000)
    expect(expired).not.toHaveBeenCalled()
  })
})
