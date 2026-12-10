import { describe, expect, it } from 'vitest'
import { createToldOfPublishing } from '../told.js'

describe('what the page knows of whether the node holds something it announces', () => {
  it('is nothing held until the page says so, and tells each change once', () => {
    const told = createToldOfPublishing()
    expect(told.held()).toBe(false)
    expect(told.holds()).toBe(false)
    expect(told.hold(false)).toBe(false)
    expect(told.hold(true)).toBe(true)
    expect(told.held()).toBe(true)
    expect(told.holds()).toBe(true)
    expect(told.hold(true)).toBe(false)
    expect(told.hold(false)).toBe(true)
    expect(told.held()).toBe(false)
  })
})
