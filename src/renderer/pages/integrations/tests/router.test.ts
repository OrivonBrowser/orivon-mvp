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
    ['/loading', { view: 'loading' }]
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

  it('corrects an address that names a place in another way', () => {
    expect(placeFor('/health/', '?x=1')).toEqual({ place: { view: 'health' }, canonical: '/health' })
    expect(placeFor('/type/search/')).toEqual({ place: { view: 'type', type: 'search' }, canonical: '/type/search' })
  })
})

describe('pathFor', () => {
  it('is the inverse of placeFor', () => {
    for (const path of ['/', '/type/dashboard', '/health', '/loading', `/entry/${encodeURIComponent('https://a.example#b')}`]) {
      expect(pathFor(placeFor(path).place)).toBe(path)
    }
  })
})
