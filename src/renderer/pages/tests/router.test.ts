import { describe, expect, it } from 'vitest'
import type { Section } from '../settings/model.js'
import { pathFor, placeFor, restOf, rowFromHash, sectionFor } from '../settings/router.js'

const SECTIONS: readonly Section[] = [
  { id: 'appearance', title: 'Appearance', rows: [] },
  { id: 'search', title: 'Search', rows: [] },
  { id: 'places', title: 'Places', rows: [], body: () => () => {} },
  { id: 'behavior', title: 'Behavior', rows: [] }
]

describe('placeFor', () => {
  it('finds the section a path names, and asks for no change when the path is canonical', () => {
    expect(placeFor('/search', SECTIONS)).toEqual({ section: SECTIONS[1], group: null, rest: '', canonicalPath: null })
  })

  it.each(['/', '', '/nope', '/nope/deeper', '/__proto__', '/toString'])('falls back to the first section for %j and says where it lives', (path) => {
    expect(placeFor(path, SECTIONS)).toEqual({ section: SECTIONS[0], group: null, rest: '', canonicalPath: '/appearance' })
  })

  it('canonicalises a trailing slash or a sub-path on a real section', () => {
    expect(placeFor('/search/', SECTIONS).canonicalPath).toBe('/search')
    expect(placeFor('/search/extra', SECTIONS).canonicalPath).toBe('/search')
  })

  it('keeps a section without a body to its name, whatever the query or hash say', () => {
    expect(placeFor('/search', SECTIONS, '?a=1', '#b')).toEqual({ section: SECTIONS[1], group: null, rest: '', canonicalPath: null })
    expect(placeFor('/search/extra', SECTIONS, '?a=1', '#b').canonicalPath).toBe('/search')
  })

  it('hands a section with a body the rest of the address, path, query and hash, as it came', () => {
    expect(placeFor('/places', SECTIONS)).toEqual({ section: SECTIONS[2], group: null, rest: '', canonicalPath: null })
    expect(placeFor('/places/type/dashboard', SECTIONS, '?id=a%2Fb&x', '#sc-1')).toEqual({ section: SECTIONS[2], group: null, rest: '/type/dashboard?id=a%2Fb&x#sc-1', canonicalPath: null })
    expect(placeFor('/places', SECTIONS, '?id=a', '').rest).toBe('?id=a')
    expect(placeFor('/places', SECTIONS, '', '#top').rest).toBe('#top')
    expect(placeFor('/places/', SECTIONS).rest).toBe('/')
  })

  it('moves only the extra slashes in front of a section with a body, never its query or hash', () => {
    expect(placeFor('//places/x', SECTIONS, '?q', '#h')).toEqual({ section: SECTIONS[2], group: null, rest: '/x?q#h', canonicalPath: '/places/x?q#h' })
  })

  it.each([
    ['/startup', 'behavior', 'On start-up'],
    ['/accessibility', 'behavior', 'Accessibility'],
    ['/tabs', 'behavior', 'Tabs and windows'],
    ['/content', 'appearance', 'Spelling']
  ])('opens %s in the section that holds its rows now, at their group, and says its address is the section\'s', (path, id, group) => {
    const section = SECTIONS.find((each) => each.id === id)
    expect(placeFor(path, SECTIONS)).toEqual({ section, group, rest: '', canonicalPath: `/${id}` })
    expect(placeFor(`${path}/`, SECTIONS).canonicalPath).toBe(`/${id}`)
  })

  it('keeps the hash of a moved address, which may name one of its rows', () => {
    expect(placeFor('/startup', SECTIONS, '', '#home-url').canonicalPath).toBe('/behavior#home-url')
    expect(placeFor('/startup', SECTIONS, '?x=1', '').canonicalPath).toBe('/behavior')
  })

  it('names no group for a section that did not move, and none for a name only an object has', () => {
    expect(placeFor('/behavior', SECTIONS)).toEqual({ section: SECTIONS[3], group: null, rest: '', canonicalPath: null })
    expect(placeFor('/constructor', SECTIONS).group).toBeNull()
    expect(sectionFor('hasOwnProperty', SECTIONS)).toBeUndefined()
  })

  it('does not follow a moved address to a page whose sections do not hold it', () => {
    expect(placeFor('/startup', SECTIONS.slice(0, 3))).toEqual({ section: SECTIONS[0], group: null, rest: '', canonicalPath: '/appearance' })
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
