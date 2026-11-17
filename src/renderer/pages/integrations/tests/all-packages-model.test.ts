import { describe, expect, it } from 'vitest'
import { ALL_FILTER, filterNamed, filtersOf, keptBy, packageCountWords, sortedPackages } from '../all-packages-model.js'
import { INDEX } from '../registry.js'
import type { IntegrationRow, IntegrationType, PackageCard, PackageMember } from '../types.js'

const member = (type: IntegrationType, name: string, entry?: string): PackageMember => ({ type, name, ...(entry === undefined ? {} : { entry }) })
const card = (name: string, members: readonly PackageMember[], extra: Partial<PackageCard> = {}): PackageCard =>
  ({ name, title: name, builtIn: name.startsWith('orivon.'), verified: false, members, hasGui: false, ...extra })
const row = (id: string, key: string): Pick<IntegrationRow, 'id' | 'key'> => ({ id, key })

const IPFS = card('orivon.ipfs', [member('network-node', 'IPFS node', 'a'), member('data-gathering', 'IPFS load', 'b'), member('protocol', 'ipfs://')])
const ENS = card('orivon.ens', [member('name-resolution', 'ENS', 'c')])
const PRICES = card('com.example.prices', [member('network-node', 'Price feed', 'd')], { origin: 'https://prices.example' })
const OPENAI = card('orivon.model-1', [member('network-node', 'OpenAI', 'e')])
const ROWS = [row('a', 'IPFS_0_1'), row('d', 'PRICE_0_1'), row('e', 'LLM_0_1')]

describe('the order of the list', () => {
  it('puts the browser\'s own packages first and the installed ones after them, each group in the order it was given', () => {
    expect(sortedPackages([PRICES, IPFS, card('org.b.app', []), ENS]).map((each) => each.name)).toEqual(['orivon.ipfs', 'orivon.ens', 'com.example.prices', 'org.b.app'])
  })

  it('changes nothing for a list already in that order, and leaves the list it was given alone', () => {
    const given = [IPFS, ENS, PRICES]
    expect(sortedPackages(given)).toEqual(given)
    expect(sortedPackages([PRICES, IPFS])).not.toBe(given)
    expect(given.map((each) => each.name)).toEqual(['orivon.ipfs', 'orivon.ens', 'com.example.prices'])
  })
})

describe('the chips over the list', () => {
  const cards = [IPFS, ENS, PRICES, OPENAI]
  const filters = filtersOf(INDEX, cards, ROWS)

  it('start with All, which keeps every package, then one for each type some package holds, in the index\'s order, with how many it keeps', () => {
    expect(filters.map((filter) => [filter.id, filter.label, filter.count])).toEqual([
      [ALL_FILTER, 'All', 4],
      ['network-node', 'Network nodes', 3],
      ['name-resolution', 'Name resolution', 1],
      ['loading', 'Loading', 1],
      ['protocol', 'Protocols', 1],
      ['models', 'Models', 1]
    ])
  })

  it('leave out a type no package holds, so no chip keeps nothing', () => {
    expect(filters.map((filter) => filter.id)).not.toContain('payment')
    expect(filters.every((filter) => filter.count > 0)).toBe(true)
    expect(filtersOf(INDEX, [], []).map((filter) => filter.id)).toEqual([ALL_FILTER])
  })

  it('leave out Health, which is no type', () => {
    expect(filters.map((filter) => filter.id)).not.toContain('health')
  })

  it('keep the packages that hold the type, in the list\'s order', () => {
    const nodes = filterNamed(filters, 'network-node')
    expect(keptBy(nodes, cards, ROWS).map((each) => each.name)).toEqual(['orivon.ipfs', 'com.example.prices', 'orivon.model-1'])
    expect(keptBy(filterNamed(filters, 'protocol'), cards, ROWS).map((each) => each.name)).toEqual(['orivon.ipfs'])
    expect(keptBy(filterNamed(filters, ALL_FILTER), cards, ROWS)).toEqual(cards)
  })

  it('keep for Models only the packages with a member that answers the model code', () => {
    expect(keptBy(filterNamed(filters, 'models'), cards, ROWS).map((each) => each.name)).toEqual(['orivon.model-1'])
    expect(keptBy(filterNamed(filters, 'models'), cards, [row('a', 'IPFS_0_1')])).toEqual([])
  })

  it('fall back to All for a chip the list no longer has', () => {
    expect(filterNamed(filters, 'payment').id).toBe(ALL_FILTER)
    expect(filterNamed(filters, 'protocol').id).toBe('protocol')
  })
})

describe('the count', () => {
  it('says "1 package" for one and "N packages" for any other number', () => {
    expect(packageCountWords(0)).toBe('0 packages')
    expect(packageCountWords(1)).toBe('1 package')
    expect(packageCountWords(24)).toBe('24 packages')
  })
})
