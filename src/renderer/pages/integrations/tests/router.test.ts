import { describe, expect, it } from 'vitest'
import { INTEGRATION_TYPES } from '../../../../contracts/integrations.js'
import { pathFor, placeFor, restFor } from '../router.js'
import { SECTION_PATH } from '../section-path.js'

const IN = SECTION_PATH

describe('placeFor', () => {
  it('reads the section itself as the index, with nothing to correct', () => {
    expect(placeFor(IN, '')).toEqual({ place: { view: 'index' }, canonical: null })
  })

  it('corrects a trailing slash, and an address outside the section, to the section itself', () => {
    expect(placeFor(`${IN}/`)).toEqual({ place: { view: 'index' }, canonical: IN })
    expect(placeFor('/type/network-node')).toEqual({ place: { view: 'index' }, canonical: IN })
    expect(placeFor('/integrationsx/health')).toEqual({ place: { view: 'index' }, canonical: IN })
  })

  it('does not take the bare address for the first type: only an address that names the type is its list', () => {
    expect(placeFor(IN).place).not.toMatchObject({ view: 'type' })
    expect(placeFor(`${IN}/type/network-node`).place).toEqual({ view: 'type', type: 'network-node' })
  })

  it.each([
    ['/type/network-node', { view: 'type', type: 'network-node' }],
    ['/type/link-scheme', { view: 'type', type: 'link-scheme' }],
    ['/health', { view: 'health' }],
    ['/loading', { view: 'loading' }],
    ['/packages', { view: 'packages' }],
    ['/package/orivon.ipfs', { view: 'package', name: 'orivon.ipfs' }],
    ['/package/com.example.fixture-shelf', { view: 'package', name: 'com.example.fixture-shelf' }],
    ['/unpacked', { view: 'unpacked' }]
  ])('reads %s', (path, place) => {
    expect(placeFor(`${IN}${path}`)).toEqual({ place, canonical: null })
  })

  it('opens Nodes with the model code chosen for the address the Models page had', () => {
    expect(placeFor(`${IN}/models`)).toEqual({ place: { view: 'type', type: 'network-node', code: 'LLM_0_1' }, canonical: `${IN}/type/network-node?code=LLM_0_1` })
  })

  it('reads the address of every type as that type\'s list, and the address of an extension as it did', () => {
    for (const type of INTEGRATION_TYPES) expect(placeFor(`${IN}/type/${type}`), type).toEqual({ place: { view: 'type', type }, canonical: null })
  })

  it('reads an entry by its id, whatever the id holds', () => {
    const id = 'https://bisq.eth#my node/1'
    expect(placeFor(`${IN}/entry/${encodeURIComponent(id)}`)).toEqual({ place: { view: 'entry', id }, canonical: null })
    expect(placeFor(`${IN}/entry/builtin:ipfs-node`).place).toEqual({ view: 'entry', id: 'builtin:ipfs-node' })
  })

  it('reads the Info of a package by its name, and writes it back the same', () => {
    expect(placeFor(`${IN}/package/org.example.app`).place).toEqual({ view: 'package', name: 'org.example.app' })
    expect(pathFor({ view: 'package', name: 'org.example.app' })).toBe(`${IN}/package/org.example.app`)
    expect(pathFor({ view: 'packages' })).toBe(`${IN}/packages`)
  })

  it('reads a name written with escapes as the name, and says the address that spells it plainly', () => {
    expect(placeFor(`${IN}/package/orivon%2Eipfs`)).toEqual({ place: { view: 'package', name: 'orivon.ipfs' }, canonical: `${IN}/package/orivon.ipfs` })
    expect(placeFor(`${IN}/package/%6Frivon.ipfs`).place).toEqual({ view: 'package', name: 'orivon.ipfs' })
  })

  it('corrects the address of the list of every package, and of a package, when more follows it', () => {
    expect(placeFor(`${IN}/packages/`)).toEqual({ place: { view: 'packages' }, canonical: `${IN}/packages` })
    expect(placeFor(`${IN}/packages/orivon.ipfs`)).toEqual({ place: { view: 'packages' }, canonical: `${IN}/packages` })
    expect(placeFor(`${IN}/package/orivon.ipfs/more`)).toEqual({ place: { view: 'package', name: 'orivon.ipfs' }, canonical: `${IN}/package/orivon.ipfs` })
  })

  it.each([
    ['/package'],
    ['/package/'],
    ['/package/Orivon.IPFS'],
    ['/package/ipfs'],
    ['/package/orivon..ipfs'],
    ['/package/orivon.ipfs-'],
    ['/package/orivon%2Fipfs'],
    ['/package/%E0%A4%A'],
    ['/package/..%2F..%2Fhealth'],
    [`/package/${'a.'.repeat(200)}b`]
  ])('sends %s, which names no package, to the index and says the address to show', (path) => {
    expect(placeFor(`${IN}${path}`)).toEqual({ place: { view: 'index' }, canonical: IN })
  })

  it.each([
    ['/type/nothing'],
    ['/type'],
    ['/entry'],
    ['/entry/%E0%A4%A'],
    [`/entry/${'x'.repeat(2000)}`],
    ['/somewhere/else']
  ])('sends %s to the index and says the address to show', (path) => {
    expect(placeFor(`${IN}${path}`)).toEqual({ place: { view: 'index' }, canonical: IN })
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

  it('reads the scheme the Link schemes page has chosen, and writes it back the same', () => {
    expect(placeFor(`${IN}/type/link-scheme`, '?scheme=magnet')).toEqual({ place: { view: 'type', type: 'link-scheme', scheme: 'magnet' }, canonical: null })
    expect(pathFor({ view: 'type', type: 'link-scheme', scheme: 'magnet' })).toBe(`${IN}/type/link-scheme?scheme=magnet`)
    expect(pathFor({ view: 'type', type: 'link-scheme' })).toBe(`${IN}/type/link-scheme`)
    expect(restFor({ view: 'type', type: 'link-scheme', scheme: 'web+x' })).toBe('/type/link-scheme?scheme=web%2Bx')
    expect(placeFor(`${IN}/type/link-scheme`, '?scheme=web%2Bx').place).toEqual({ view: 'type', type: 'link-scheme', scheme: 'web+x' })
  })

  it.each([
    ['?scheme='],
    ['?scheme=Magnet'],
    ['?scheme=1magnet'],
    ['?scheme=mag%20net'],
    ['?scheme=mag%3Anet'],
    [`?scheme=${'a'.repeat(65)}`],
    ['?other=magnet']
  ])('sends %s, which names no scheme, to the list of link schemes and says the address to show', (search) => {
    expect(placeFor(`${IN}/type/link-scheme`, search)).toEqual({ place: { view: 'type', type: 'link-scheme' }, canonical: `${IN}/type/link-scheme` })
  })

  it('reads a scheme only under the Link schemes type', () => {
    expect(placeFor(`${IN}/type/search`, '?scheme=magnet')).toEqual({ place: { view: 'type', type: 'search' }, canonical: `${IN}/type/search` })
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
    for (const path of ['', '/type/dashboard', '/type/library', '/type/web3-score', '/type/extension', '/type/extension/shortcuts', '/health', '/loading', '/packages', '/package/orivon.ipfs', '/unpacked', `/entry/${encodeURIComponent('https://a.example#b')}`]) {
      expect(pathFor(placeFor(`${IN}${path}`).place)).toBe(`${IN}${path}`)
    }
    const url = new URL(`${IN}/type/extension/details?id=a%20b%26c`, 'orivon://settings')
    expect(pathFor(placeFor(url.pathname, url.search).place)).toBe(`${IN}/type/extension/details?id=a%20b%26c`)
  })

  it('starts every address with the section it sits in, and restFor leaves that part out', () => {
    expect(pathFor({ view: 'type', type: 'network-node' })).toBe('/integrations/type/network-node')
    expect(restFor({ view: 'index' })).toBe('')
    expect(restFor({ view: 'type', type: 'network-node' })).toBe('/type/network-node')
    expect(restFor({ view: 'type', type: 'extension', extension: { view: 'details', id: 'a b' } })).toBe('/type/extension/details?id=a%20b')
    expect(restFor({ view: 'health' })).toBe('/health')
    expect(restFor({ view: 'packages' })).toBe('/packages')
    expect(restFor({ view: 'package', name: 'orivon.ipfs' })).toBe('/package/orivon.ipfs')
  })
})

describe('the code of the Nodes page', () => {
  it('reads the code the address names, and writes it back the same', () => {
    expect(placeFor(`${IN}/type/network-node`, '?code=ETH_PRICE_0_1')).toEqual({ place: { view: 'type', type: 'network-node', code: 'ETH_PRICE_0_1' }, canonical: null })
    expect(pathFor({ view: 'type', type: 'network-node', code: 'ETH_PRICE_0_1' })).toBe(`${IN}/type/network-node?code=ETH_PRICE_0_1`)
    expect(restFor({ view: 'type', type: 'network-node', code: 'ETH_PRICE_0_1' })).toBe('/type/network-node?code=ETH_PRICE_0_1')
  })

  it('reads the address of the page with no code as the page, which chooses its first code', () => {
    expect(placeFor(`${IN}/type/network-node`, '')).toEqual({ place: { view: 'type', type: 'network-node' }, canonical: null })
  })

  it('writes a code an installed integration holds with its characters escaped, and reads it back', () => {
    const code = 'MINE_0_1@x.eth'
    const path = pathFor({ view: 'type', type: 'network-node', code })
    expect(path).toBe(`${IN}/type/network-node?code=MINE_0_1%40x.eth`)
    expect(placeFor(`${IN}/type/network-node`, '?code=MINE_0_1%40x.eth')).toEqual({ place: { view: 'type', type: 'network-node', code }, canonical: null })
  })

  it('drops an empty code, and a code that is far too long, from the address it corrects to', () => {
    expect(placeFor(`${IN}/type/network-node`, '?code=')).toEqual({ place: { view: 'type', type: 'network-node' }, canonical: `${IN}/type/network-node` })
    const long = 'A'.repeat(2000)
    expect(placeFor(`${IN}/type/network-node`, `?code=${long}`).place).toEqual({ view: 'type', type: 'network-node' })
  })

  it('takes no code on the page of another type', () => {
    expect(placeFor(`${IN}/type/link-scheme`, '?code=ETH_PRICE_0_1')).toEqual({ place: { view: 'type', type: 'link-scheme' }, canonical: `${IN}/type/link-scheme` })
  })
})
