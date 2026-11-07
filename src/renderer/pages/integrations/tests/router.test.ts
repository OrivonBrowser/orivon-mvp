import { describe, expect, it } from 'vitest'
import { pathFor, placeFor } from '../router.js'

describe('placeFor', () => {
  it('reads the root as the first type, with nothing to correct', () => {
    expect(placeFor('/', '')).toEqual({ place: { view: 'type', type: null }, canonical: null })
  })

  it.each([
    ['/type/network-node', { view: 'type', type: 'network-node' }],
    ['/type/link-scheme', { view: 'type', type: 'link-scheme' }],
    ['/health', { view: 'health' }],
    ['/loading', { view: 'loading' }],
    ['/models', { view: 'models' }]
  ])('reads %s', (path, place) => {
    expect(placeFor(path)).toEqual({ place, canonical: null })
  })

  it('reads an entry by its id, whatever the id holds', () => {
    const id = 'https://bisq.eth#my node/1'
    expect(placeFor(`/entry/${encodeURIComponent(id)}`)).toEqual({ place: { view: 'entry', id }, canonical: null })
    expect(placeFor('/entry/builtin:ipfs-node').place).toEqual({ view: 'entry', id: 'builtin:ipfs-node' })
  })

  it.each([
    ['/type/nothing'],
    ['/type'],
    ['/entry'],
    ['/entry/%E0%A4%A'],
    [`/entry/${'x'.repeat(2000)}`],
    ['/somewhere/else']
  ])('sends %s to the first type and says the address to show', (path) => {
    expect(placeFor(path)).toEqual({ place: { view: 'type', type: null }, canonical: '/' })
  })

  it.each([
    ['/type/extension', { view: 'type', type: 'extension' }],
    ['/type/extension/shortcuts', { view: 'type', type: 'extension', extension: { view: 'shortcuts', id: null } }],
    ['/type/extension/details?id=abc', { view: 'type', type: 'extension', extension: { view: 'details', id: 'abc' } }]
  ])('reads %s inside the Extensions type', (path, place) => {
    const [pathname = '', search = ''] = path.split(/(?=\?)/)
    expect(placeFor(pathname, search)).toEqual({ place, canonical: null })
  })

  it('sends a place under Extensions that names no view, or a details view with no extension, to its list', () => {
    expect(placeFor('/type/extension/nothing')).toEqual({ place: { view: 'type', type: 'extension' }, canonical: '/type/extension' })
    expect(placeFor('/type/extension/details')).toEqual({ place: { view: 'type', type: 'extension' }, canonical: '/type/extension' })
    expect(placeFor('/type/extension/')).toEqual({ place: { view: 'type', type: 'extension' }, canonical: '/type/extension' })
  })

  it('corrects an address under Extensions that names a place in another way', () => {
    expect(placeFor('/type/extension/shortcuts/', '')).toMatchObject({ canonical: '/type/extension/shortcuts' })
    expect(placeFor('/type/extension/details/more', '?id=abc&x=1')).toMatchObject({ canonical: '/type/extension/details?id=abc' })
    expect(placeFor('/type/extension/details', '?id=a%20b%26c').place).toMatchObject({ extension: { id: 'a b&c' } })
  })

  it('does not read a place under any other type', () => {
    expect(placeFor('/type/search/shortcuts')).toEqual({ place: { view: 'type', type: 'search' }, canonical: '/type/search' })
  })

  it('corrects an address that names a place in another way', () => {
    expect(placeFor('/health/', '?x=1')).toEqual({ place: { view: 'health' }, canonical: '/health' })
    expect(placeFor('/type/search/')).toEqual({ place: { view: 'type', type: 'search' }, canonical: '/type/search' })
  })
})

describe('pathFor', () => {
  it('is the inverse of placeFor', () => {
    for (const path of ['/', '/type/dashboard', '/type/extension', '/type/extension/shortcuts', '/health', '/loading', `/entry/${encodeURIComponent('https://a.example#b')}`]) {
      expect(pathFor(placeFor(path).place)).toBe(path)
    }
    const url = new URL('/type/extension/details?id=a%20b%26c', 'orivon://integrations')
    expect(pathFor(placeFor(url.pathname, url.search).place)).toBe('/type/extension/details?id=a%20b%26c')
  })
})
