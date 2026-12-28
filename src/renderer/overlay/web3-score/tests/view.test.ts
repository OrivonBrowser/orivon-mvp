import { describe, expect, it } from 'vitest'
import { marksOf, thisSiteOf } from '../view.js'

describe('thisSiteOf', () => {
  it('reads the level main sends for a site', () => {
    expect(thisSiteOf({ site: { level: 4, unscored: false } })).toEqual({ level: 4, unscored: false, unprotected: false })
    expect(thisSiteOf({ site: { level: 2, unscored: true } })).toEqual({ level: 2, unscored: true, unprotected: false })
  })

  it('has no site on a new tab, where nothing is marked', () => {
    expect(thisSiteOf({})).toBeNull()
    expect(thisSiteOf({ site: undefined })).toBeNull()
    expect(thisSiteOf(undefined)).toBeNull()
  })

  it.each([['a level of 0', 0], ['a level of 5', 5], ['a string', '2'], ['nothing', undefined]])('refuses %s', (_name, level) => {
    expect(thisSiteOf({ site: { level, unscored: false } })).toBeNull()
  })

  it('takes unscored only on Level 2', () => {
    expect(thisSiteOf({ site: { level: 3, unscored: true } })).toEqual({ level: 3, unscored: false, unprotected: false })
  })

  it('takes unprotected only on Level 1', () => {
    expect(thisSiteOf({ site: { level: 1, unscored: false, unprotected: true } })).toEqual({ level: 1, unscored: false, unprotected: true })
    expect(thisSiteOf({ site: { level: 2, unscored: false, unprotected: true } })).toEqual({ level: 2, unscored: false, unprotected: false })
  })
})

describe('marksOf', () => {
  it('is true only for the flag main sets when the tab in front has marks', () => {
    expect(marksOf({ marks: true })).toBe(true)
    for (const reply of [{ marks: false }, { marks: 'true' }, {}, null, undefined, 'x']) expect(marksOf(reply)).toBe(false)
  })
})
