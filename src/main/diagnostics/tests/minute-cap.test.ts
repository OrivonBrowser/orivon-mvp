import { describe, expect, it, vi } from 'vitest'
import { MinuteCap } from '../minute-cap.js'

function rig (limit = 3) {
  let clock = 0
  const timers: Array<{ callback: () => void, at: number }> = []
  const leftOut = vi.fn()
  const cap = new MinuteCap({
    limit, leftOut,
    now: () => clock,
    setTimer: (callback, ms) => { timers.push({ callback, at: clock + ms }) }
  })
  return {
    cap, leftOut, timers,
    /** Moves the clock without running any timer. */
    advance: (ms: number): void => { clock += ms },
    /** Moves the clock and runs the timers whose time has come. */
    tick: (ms: number): void => {
      clock += ms
      for (const timer of timers.filter((entry) => entry.at <= clock)) timer.callback()
    }
  }
}

describe('MinuteCap', () => {
  it('admits the first lines of a minute and refuses the rest', () => {
    const { cap } = rig(3)
    expect([1, 2, 3, 4, 5].map(() => cap.admit())).toEqual([true, true, true, false, false])
  })

  it('says how many were left out when the minute ends, even if nothing more is written', () => {
    const { cap, leftOut, tick } = rig(2)
    for (let i = 0; i < 12; i += 1) cap.admit()
    expect(leftOut).not.toHaveBeenCalled()

    tick(60_000)

    expect(leftOut).toHaveBeenCalledTimes(1)
    expect(leftOut).toHaveBeenCalledWith(10)
  })

  it('arms one timer per minute, however many lines are refused', () => {
    const { cap, timers } = rig(1)
    for (let i = 0; i < 50; i += 1) cap.admit()
    expect(timers).toHaveLength(1)
  })

  it('says nothing, and sets no timer, when the allowance was never exceeded', () => {
    const { cap, leftOut, tick, timers } = rig(5)
    cap.admit()
    cap.admit()
    tick(60_000)
    expect(leftOut).not.toHaveBeenCalled()
    expect(timers).toEqual([])
  })

  it('opens the next minute with a fresh allowance, and says the old count first', () => {
    const { cap, leftOut, advance } = rig(1)
    expect([cap.admit(), cap.admit(), cap.admit()]).toEqual([true, false, false])

    advance(60_000)

    expect(cap.admit()).toBe(true)
    expect(leftOut).toHaveBeenCalledWith(2)
    expect(cap.admit()).toBe(false)
  })

  it('does not say a minute\'s count twice when its timer fires after a later line already closed the minute', () => {
    const { cap, leftOut, advance, timers } = rig(1)
    cap.admit()
    cap.admit()
    advance(60_000)
    cap.admit()
    expect(leftOut).toHaveBeenCalledTimes(1)

    timers[0]!.callback()

    expect(leftOut).toHaveBeenCalledTimes(1)
  })
})
