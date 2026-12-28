import { describe, expect, it } from 'vitest'
import { BASE, pathFor, placeFor } from '../router.js'

describe('placeFor', () => {
  it('knows the three places', () => {
    expect(placeFor('/', '')).toEqual({ view: 'list', id: null })
    expect(placeFor('/shortcuts', '')).toEqual({ view: 'shortcuts', id: null })
    expect(placeFor('/details', '?id=abc')).toEqual({ view: 'details', id: 'abc' })
  })

  it.each([['', ''], ['/nope', ''], ['/nope/deeper', '?id=a'], ['/__proto__', ''], ['/toString', '']])('falls back to the list for %j', (path, search) => {
    expect(placeFor(path, search)).toEqual({ view: 'list', id: null })
  })

  it('sends a details address with no extension to the list', () => {
    expect(placeFor('/details', '')).toMatchObject({ view: 'list' })
    expect(placeFor('/errors', '?id=abc')).toMatchObject({ view: 'list' })
  })

  it('reads a trailing slash, a sub-path and extra query fields as the place they start with', () => {
    expect(placeFor('/shortcuts/', '')).toMatchObject({ view: 'shortcuts' })
    expect(placeFor('/details/more', '?id=abc&x=1')).toMatchObject({ view: 'details', id: 'abc' })
  })

  it('reads an id that needed escaping', () => {
    expect(placeFor('/details', '?id=a%20b%26c')).toMatchObject({ id: 'a b&c' })
  })
})

describe('pathFor', () => {
  it('names the place in Settings, below the Integrations section and the Extensions type', () => {
    expect(BASE).toBe('/integrations/type/extension')
    expect(pathFor('list')).toBe(BASE)
    expect(pathFor('shortcuts')).toBe(`${BASE}/shortcuts`)
    expect(pathFor('details', 'a b&c')).toBe(`${BASE}/details?id=a%20b%26c`)
  })

  it('is the inverse of placeFor for every view', () => {
    for (const [view, id] of [['list', undefined], ['shortcuts', undefined], ['details', 'a b&c']] as const) {
      const url = new URL(pathFor(view, id), 'orivon://settings')
      expect(url.pathname.startsWith(BASE)).toBe(true)
      const place = placeFor(url.pathname.slice(BASE.length), url.search)
      expect(place.view).toBe(view)
      if (id !== undefined) expect(place.id).toBe(id)
    }
  })
})
