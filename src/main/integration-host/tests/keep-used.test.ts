import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { keepUsed } from '../keep-used.js'

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('keeping a host used while its page is shown', () => {
  it('touches the host at each interval and not before', () => {
    const touch = vi.fn()
    const stop = keepUsed(touch, 1_000)
    vi.advanceTimersByTime(999)
    expect(touch).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(touch).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(3_000)
    expect(touch).toHaveBeenCalledTimes(4)
    stop()
  })

  it('stops touching once it is stopped, and stopping twice does no harm', () => {
    const touch = vi.fn()
    const stop = keepUsed(touch, 1_000)
    vi.advanceTimersByTime(1_000)
    stop()
    stop()
    vi.advanceTimersByTime(10_000)
    expect(touch).toHaveBeenCalledTimes(1)
  })
})
