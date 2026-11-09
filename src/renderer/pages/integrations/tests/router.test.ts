import { describe, expect, it } from 'vitest'
import { pathFor, placeFor, restFor } from '../router.js'
import { SECTION_PATH } from '../section-path.js'

const IN = SECTION_PATH

describe('placeFor', () => {
  it('reads the section itself as the first type, with nothing to correct', () => {
    expect(placeFor(IN, '')).toEqual({ place: { view: 'type', type: null }, canonical: null })
  })

  it('corrects a trailing slash, and an address outside the section, to the section itself', () => {
    expect(placeFor(`${IN}/`)).toEqual({ place: { view: 'type', type: null }, canonical: IN })
    expect(placeFor('/type/network-node')).toEqual({ place: { view: 'type', type: null }, canonical: IN })
    expect(placeFor('/integrationsx/health')).toEqual({ place: { view: 'type', type: null }, canonical: IN })
  })

  it.each([
    ['/type/network-node', { view: 'type', type: 'network-node' }],
    ['/type/link-scheme', { view: 'type', type: 'link-scheme' }],
    ['/health', { view: 'health' }],
    ['/loading', { view: 'loading' }],
    ['/models', { view: 'models' }]
  ])('reads %s', (path, place) => {
    expect(placeFor(`${IN}${path}`)).toEqual({ place, canonical: null })
  })

  it('reads an entry by its id, whatever the id holds', () => {
    const id = 'https://bisq.eth#my node/1'
    expect(placeFor(`${IN}/entry/${encodeURIComponent(id)}`)).toEqual({ place: { view: 'entry', id }, canonical: null })
    expect(placeFor(`${IN}/entry/builtin:ipfs-node`).place).toEqual({ view: 'entry', id: 'builtin:ipfs-node' })
  })

  it.each([
    ['/type/nothing'],
    ['/type'],
    ['/entry'],
    ['/entry/%E0%A4%A'],
    [`/entry/${'x'.repeat(2000)}`],
    ['/somewhere/else']
  ])('sends %s to the first type and says the address to show', (path) => {
    expect(placeFor(`${IN}${path}`)).toEqual({ place: { view: 'type', type: null }, canonical: IN })
  })

  it.each([
    ['/type/extension', { view: 'type', type: 'extension' }],
    ['/type/extension/shortcuts', { view: 'type', type: 'extension', extension: { view: 'shortcuts', id: null } }],
    ['/type/extension/details?id=abc', { view: 'type', type: 'extension', extension: { view: 'details', id: 'abc' } }]
  ])('reads %s inside the Extensions type', (path, place) => {
    const [pathname = '', search = ''] = path.split(/(?=\?)/)
    expect(placeFor(`${IN}${pathname}`, search)).toEqual({ place, canonical: null })
  })

  it('sends a place under Extensions that names no view, or a details view with no extension, to its list', () => {
    expect(placeFor(`${IN}/type/extension/nothing`)).toEqual({ place: { view: 'type', type: 'extension' }, canonical: `${IN}/type/extension` })
    expect(placeFor(`${IN}/type/extension/details`)).toEqual({ place: { view: 'type', type: 'extension' }, canonical: `${IN}/type/extension` })
    expect(placeFor(`${IN}/type/extension/`)).toEqual({ place: { view: 'type', type: 'extension' }, canonical: `${IN}/type/extension` })
  })

  it('corrects an address under Extensions that names a place in another way', () => {
    expect(placeFor(`${IN}/type/extension/shortcuts/`, '')).toMatchObject({ canonical: `${IN}/type/extension/shortcuts` })
    expect(placeFor(`${IN}/type/extension/details/more`, '?id=abc&x=1')).toMatchObject({ canonical: `${IN}/type/extension/details?id=abc` })
    expect(placeFor(`${IN}/type/extension/details`, '?id=a%20b%26c').place).toMatchObject({ extension: { id: 'a b&c' } })
  })

  it('does not read a place under any other type', () => {
    expect(placeFor(`${IN}/type/search/shortcuts`)).toEqual({ place: { view: 'type', type: 'search' }, canonical: `${IN}/type/search` })
  })

  it('corrects an address that names a place in another way', () => {
    expect(placeFor(`${IN}/health/`, '?x=1')).toEqual({ place: { view: 'health' }, canonical: `${IN}/health` })
    expect(placeFor(`${IN}/type/search/`)).toEqual({ place: { view: 'type', type: 'search' }, canonical: `${IN}/type/search` })
  })
})

describe('pathFor', () => {
  it('is the inverse of placeFor', () => {
    for (const path of ['', '/type/dashboard', '/type/extension', '/type/extension/shortcuts', '/health', '/loading', `/entry/${encodeURIComponent('https://a.example#b')}`]) {
      expect(pathFor(placeFor(`${IN}${path}`).place)).toBe(`${IN}${path}`)
    }
    const url = new URL(`${IN}/type/extension/details?id=a%20b%26c`, 'orivon://settings')
    expect(pathFor(placeFor(url.pathname, url.search).place)).toBe(`${IN}/type/extension/details?id=a%20b%26c`)
  })

  it('starts every address with the section it sits in, and restFor leaves that part out', () => {
    expect(pathFor({ view: 'type', type: 'network-node' })).toBe('/integrations/type/network-node')
    expect(restFor({ view: 'type', type: null })).toBe('')
    expect(restFor({ view: 'type', type: 'network-node' })).toBe('/type/network-node')
    expect(restFor({ view: 'type', type: 'extension', extension: { view: 'details', id: 'a b' } })).toBe('/type/extension/details?id=a%20b')
    expect(restFor({ view: 'health' })).toBe('/health')
  })
})
