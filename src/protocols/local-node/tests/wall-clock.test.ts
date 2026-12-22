import { describe, expect, it } from 'vitest'
import { movedWallClock } from '../wall-clock.js'

describe('movedWallClock', () => {
  const clock = { now: () => ({ seconds: 1_800_000_000n, nanoseconds: 999_000_000 }), resolution: () => ({ seconds: 0n, nanoseconds: 1_000 }) }

  it('moves the node\'s time by the lead, in either direction, carrying the nanoseconds', () => {
    expect(movedWallClock(clock, () => 2_002).now()).toEqual({ seconds: 1_800_000_003n, nanoseconds: 1_000_000 })
    expect(movedWallClock(clock, () => -2 * 86_400_000).now()).toEqual({ seconds: 1_799_827_200n, nanoseconds: 999_000_000 })
    expect(movedWallClock(clock, () => 0).now()).toEqual(clock.now())
  })

  it('reads the lead at each ask, and keeps the rest of the interface', () => {
    let lead = 0
    const moved = movedWallClock(clock, () => lead)
    lead = 1_000
    expect(moved.now().seconds).toBe(1_800_000_001n)
    expect(moved['resolution']).toBe(clock.resolution)
  })
})
