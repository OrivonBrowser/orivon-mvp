import { describe, expect, it } from 'vitest'
import { FIRST_PUNCH_PORT, PUNCH_PORTS, createPunchPort } from '../punch-port.js'

/** A random source that walks `values` (each a fraction of the range), then repeats the last. */
function sequence (...values: number[]): () => number {
  let next = 0
  return () => values[Math.min(next++, values.length - 1)] ?? 0
}

const portAt = (fraction: number): number => FIRST_PUNCH_PORT + Math.floor(fraction * PUNCH_PORTS)

describe('the port a publishing node dials from', () => {
  it('is chosen from 49152 to 65151, the range of the router grant of the package, whichever end the random number falls on', () => {
    expect(createPunchPort({ binds: () => true, random: () => 0 }).hold([])).toBe(49_152)
    expect(createPunchPort({ binds: () => true, random: () => 0.999999999 }).hold([])).toBe(65_151)
    expect(FIRST_PUNCH_PORT + PUNCH_PORTS - 1).toBe(65_151)
  })

  it('is held: asked again it is the same port, with no new trial', () => {
    const tried: number[] = []
    const punch = createPunchPort({ binds: (port) => { tried.push(port); return true }, random: sequence(0.25, 0.75) })
    expect(punch.current()).toBeUndefined()
    const port = punch.hold([])
    expect(port).toBe(portAt(0.25))
    expect(punch.current()).toBe(port)
    expect(punch.hold([])).toBe(port)
    expect(punch.hold([1, 2, 3])).toBe(port)
    expect(tried).toEqual([port])
  })

  it('is one a trial bind found free: a taken port is passed over for the next random one', () => {
    const taken = new Set([portAt(0.1), portAt(0.2)])
    const tried: number[] = []
    const punch = createPunchPort({ binds: (port) => { tried.push(port); return !taken.has(port) }, random: sequence(0.1, 0.2, 0.3) })
    expect(punch.hold([])).toBe(portAt(0.3))
    expect(tried).toEqual([portAt(0.1), portAt(0.2), portAt(0.3)])
  })

  it('is never one of the ports it is told to avoid, and is not tried when it is', () => {
    const tried: number[] = []
    const punch = createPunchPort({ binds: (port) => { tried.push(port); return true }, random: sequence(0.1, 0.2) })
    expect(punch.hold([portAt(0.1)])).toBe(portAt(0.2))
    expect(tried).toEqual([portAt(0.2)])
  })

  it('is chosen again when the port it holds is one it must now avoid', () => {
    const punch = createPunchPort({ binds: () => true, random: sequence(0.1, 0.2) })
    expect(punch.hold([])).toBe(portAt(0.1))
    expect(punch.hold([portAt(0.1)])).toBe(portAt(0.2))
    expect(punch.current()).toBe(portAt(0.2))
  })

  it('is none when no port can be found, after a bounded number of tries, and nothing is held', () => {
    let tries = 0
    const punch = createPunchPort({ binds: () => { tries += 1; return false } })
    expect(punch.hold([])).toBeUndefined()
    expect(punch.current()).toBeUndefined()
    expect(tries).toBeGreaterThan(8)
    expect(tries).toBeLessThanOrEqual(64)
  })

  it('is let go on release: the next hold chooses another, and release of nothing is nothing', () => {
    const punch = createPunchPort({ binds: () => true, random: sequence(0.1, 0.2) })
    punch.release()
    expect(punch.hold([])).toBe(portAt(0.1))
    punch.release()
    expect(punch.current()).toBeUndefined()
    expect(punch.hold([])).toBe(portAt(0.2))
  })

  it('does not throw when the trial bind does: that port is not free', () => {
    let calls = 0
    const punch = createPunchPort({ binds: () => { calls += 1; if (calls === 1) throw new Error('no socket'); return true }, random: sequence(0.1, 0.2) })
    expect(punch.hold([])).toBe(portAt(0.2))
  })
})
