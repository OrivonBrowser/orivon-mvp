import { describe, expect, it, vi } from 'vitest'
import { createRequestsRoad } from '../requests-road.js'

describe('the road of the host\'s own requests', () => {
  it('is not carried until main says so, in the config or in a message', () => {
    expect(createRequestsRoad(undefined).carried()).toBe(false)
    expect(createRequestsRoad(false).carried()).toBe(false)
    expect(createRequestsRoad(true).carried()).toBe(true)
    const road = createRequestsRoad(undefined)
    road.set(true)
    expect(road.carried()).toBe(true)
    road.set(false)
    expect(road.carried()).toBe(false)
  })

  it('is not carried after a message that is not a boolean, as a road no one told is not, and says so', () => {
    const log = vi.fn()
    for (const message of [undefined, null, 'true', 1, {}, []]) {
      const road = createRequestsRoad(true, log)
      road.set(message)
      expect(road.carried()).toBe(false)
    }
    expect(log).toHaveBeenCalledTimes(6)
    const told = createRequestsRoad(false, log)
    told.set(true)
    expect(told.carried()).toBe(true)
    const none = createRequestsRoad('yes', log)
    expect(none.carried()).toBe(false)
  })
})
