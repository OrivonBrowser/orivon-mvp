import { afterEach, describe, expect, it, vi } from 'vitest'
import { hostRoadCarried, noteHostRoad, onHostRoad } from '../host-road.js'

afterEach(() => { noteHostRoad(false) })

describe('the road of the requests made with no session', () => {
  it('is not carried until the controller says so, and follows what it says', () => {
    expect(hostRoadCarried()).toBe(false)
    noteHostRoad(true)
    expect(hostRoadCarried()).toBe(true)
    noteHostRoad(false)
    expect(hostRoadCarried()).toBe(false)
  })

  it('tells each listener at a change, in order, and no one at a repeat, until it is stopped', () => {
    const told: string[] = []
    const first = vi.fn((carried: boolean) => { told.push(`first ${String(carried)}`) })
    const second = vi.fn((carried: boolean) => { told.push(`second ${String(carried)}`) })
    const stopFirst = onHostRoad(first)
    onHostRoad(second)()
    noteHostRoad(false)
    noteHostRoad(true)
    noteHostRoad(true)
    stopFirst()
    noteHostRoad(false)
    expect(told).toEqual(['first true'])
    expect(second).not.toHaveBeenCalled()
  })
})
