import { describe, expect, it } from 'vitest'
import { PUBLISH_HELD, PUBLISH_HELD_VALUE, PUBLISH_YES_VALUE, toldOfValues } from '../../node-report.js'
import { createToldOfPublishing } from '../told.js'

describe('what the browser says of whether the node holds something it announces', () => {
  it('is nothing held until the browser says so, and tells each change once', () => {
    const told = createToldOfPublishing()
    expect(told.held()).toBe(false)
    expect(told.takeHeld({})).toBe(false)
    expect(told.takeHeld({ [PUBLISH_HELD_VALUE]: PUBLISH_HELD })).toBe(true)
    expect(told.held()).toBe(true)
    expect(told.takeHeld({ [PUBLISH_HELD_VALUE]: PUBLISH_HELD })).toBe(false)
    expect(told.takeHeld({})).toBe(true)
    expect(told.held()).toBe(false)
  })

  it('reads a word that is not the held word as nothing held, and values it could not read as no change', () => {
    const told = createToldOfPublishing()
    told.takeHeld({ [PUBLISH_HELD_VALUE]: PUBLISH_HELD })
    expect(told.takeHeld(undefined)).toBe(false)
    expect(told.held()).toBe(true)
    expect(told.takeHeld({ [PUBLISH_HELD_VALUE]: 'maybe' })).toBe(true)
    expect(told.held()).toBe(false)
  })
})

describe('what the browser says of the person\'s yes to publishing', () => {
  it('is a yes only when the count grows after the first look, which only sets the count', () => {
    const told = createToldOfPublishing()
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '3' })).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '3' })).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '4' })).toBe(true)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '4' })).toBe(false)
  })

  it('takes a first look with no yes as a count of none, so the next yes is told', () => {
    const told = createToldOfPublishing()
    expect(told.takeYes({})).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '1' })).toBe(true)
  })

  it('takes values it could not read, and a count that is no count, for no yes', () => {
    const told = createToldOfPublishing()
    expect(told.takeYes(undefined)).toBe(false)
    expect(told.takeYes({})).toBe(false)
    expect(told.takeYes(undefined)).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: 'many' })).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '-2' })).toBe(false)
    expect(told.takeYes({ [PUBLISH_YES_VALUE]: '1' })).toBe(true)
  })
})

describe('the values the page is lent for it', () => {
  it('read as none before a yes and while nothing is held, and as the words say otherwise', () => {
    expect(toldOfValues({})).toEqual({ yes: 0, held: false })
    expect(toldOfValues({ [PUBLISH_YES_VALUE]: '2', [PUBLISH_HELD_VALUE]: PUBLISH_HELD })).toEqual({ yes: 2, held: true })
  })
})
