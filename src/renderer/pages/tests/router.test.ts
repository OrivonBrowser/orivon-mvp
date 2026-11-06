import { describe, expect, it } from 'vitest'
import type { Section } from '../settings/model.js'
import { pathFor, placeFor, restOf, rowFromHash } from '../settings/router.js'

const SECTIONS: readonly Section[] = [
  { id: 'appearance', title: 'Appearance', rows: [] },
  { id: 'search', title: 'Search', rows: [] },
  { id: 'places', title: 'Places', rows: [], body: () => () => {} }
]

describe('placeFor', () => {
  it('finds the section a path names, and asks for no change when the path is canonical', () => {
    expect(placeFor('/search', SECTIONS)).toEqual({ section: SECTIONS[1], rest: '', canonicalPath: null })
  })

  it.each(['/', '', '/nope', '/nope/deeper', '/__proto__', '/toString'])('falls back to the first section for %j and says where it lives', (path) => {
    expect(placeFor(path, SECTIONS)).toEqual({ section: SECTIONS[0], rest: '', canonicalPath: '/appearance' })
  })

  it('canonicalises a trailing slash or a sub-path on a real section', () => {
    expect(placeFor('/search/', SECTIONS).canonicalPath).toBe('/search')
    expect(placeFor('/search/extra', SECTIONS).canonicalPath).toBe('/search')
  })

  it('keeps a section without a body to its name, whatever the query or hash say', () => {
    expect(placeFor('/search', SECTIONS, '?a=1', '#b')).toEqual({ section: SECTIONS[1], rest: '', canonicalPath: null })
    expect(placeFor('/search/extra', SECTIONS, '?a=1', '#b').canonicalPath).toBe('/search')
  })

  it('hands a section with a body the rest of the address, path, query and hash, as it came', () => {
    expect(placeFor('/places', SECTIONS)).toEqual({ section: SECTIONS[2], rest: '', canonicalPath: null })
    expect(placeFor('/places/type/dashboard', SECTIONS, '?id=a%2Fb&x', '#sc-1')).toEqual({ section: SECTIONS[2], rest: '/type/dashboard?id=a%2Fb&x#sc-1', canonicalPath: null })
    expect(placeFor('/places', SECTIONS, '?id=a', '').rest).toBe('?id=a')
    expect(placeFor('/places', SECTIONS, '', '#top').rest).toBe('#top')
    expect(placeFor('/places/', SECTIONS).rest).toBe('/')
  })

  it('moves only the extra slashes in front of a section with a body, never its query or hash', () => {
    expect(placeFor('//places/x', SECTIONS, '?q', '#h')).toEqual({ section: SECTIONS[2], rest: '/x?q#h', canonicalPath: '/places/x?q#h' })
  })

  it('refuses a page with no sections', () => {
    expect(() => placeFor('/', [])).toThrow()
  })
})

describe('pathFor', () => {
  it('is the address of a section', () => {
    expect(pathFor(SECTIONS[1] as Section)).toBe('/search')
  })

  it('adds a rest for a section with a body and drops it for any other', () => {
    expect(pathFor(SECTIONS[2] as Section, '/type/x?id=1#h')).toBe('/places/type/x?id=1#h')
    expect(pathFor(SECTIONS[2] as Section, 'type/x')).toBe('/places/type/x')
    expect(pathFor(SECTIONS[1] as Section, '/type/x')).toBe('/search')
  })
})

describe('restOf', () => {
  it.each([['', ''], ['/a', '/a'], ['?a', '?a'], ['#a', '#a'], ['a', '/a']])('turns %j into %j', (rest, expected) => {
    expect(restOf(rest)).toBe(expected)
  })
})

describe('rowFromHash', () => {
  it('names the row an address ends with, decoded', () => {
    expect(rowFromHash(SECTIONS[1] as Section, '#clear%20data')).toBe('clear data')
  })

  it.each(['', '#', '#%E0%A4%A'])('names none for %j', (hash) => {
    expect(rowFromHash(SECTIONS[1] as Section, hash)).toBeNull()
  })

  it('leaves the hash of a section with a body to it', () => {
    expect(rowFromHash(SECTIONS[2] as Section, '#sc-1')).toBeNull()
  })
})
