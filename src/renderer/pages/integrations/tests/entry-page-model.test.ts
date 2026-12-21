import { describe, expect, it } from 'vitest'
import { heroFacts, heroTint, kindPlace, packageOf } from '../entry-page-model.js'
import { tintOf } from '../package-model.js'
import type { EntryDetail, IntegrationType, PackageCard } from '../types.js'

const card = (name: string, entries: ReadonlyArray<string | undefined>, title = 'Price desk'): PackageCard =>
  ({ name, title, builtIn: false, verified: false, hasGui: false, members: entries.map((entry) => ({ type: 'network-node', name: 'A node', ...(entry === undefined ? { alwaysOn: true as const } : { entry }) })) })

const detail = (extra: Partial<EntryDetail> = {}): EntryDetail =>
  ({ id: 'desk', name: 'Price desk', type: 'network-node', builtIn: false, chips: ['Network node', 'BTC_PRICE_0_1', 'ETH_PRICE_0_1'], about: '', provides: [], ...extra }) as unknown as EntryDetail

describe('the package an integration page says it is part of', () => {
  it('is the package whose members name the integration, and none when no package lists it', () => {
    const cards = [card('com.example.other', ['x']), card('com.example.pricedesk', [undefined, 'desk'])]
    expect(packageOf(cards, 'desk')?.name).toBe('com.example.pricedesk')
    expect(packageOf(cards, 'nobody')).toBeUndefined()
    expect(packageOf([], 'desk')).toBeUndefined()
  })

  it('is not found through a protocol the browser always serves, which has no row of its own', () => {
    expect(packageOf([card('orivon.web3', [undefined])], 'orivon.web3')).toBeUndefined()
  })
})

describe('what the hero says besides the name', () => {
  it('splits the chips main sent into the type and the codes', () => {
    const facts = heroFacts(detail(), undefined)
    expect(facts.kind).toBe('Network node')
    expect(facts.codes).toEqual(['BTC_PRICE_0_1', 'ETH_PRICE_0_1'])
  })

  it('reads a widget, which main gives one chip, as a kind with no codes', () => {
    expect(heroFacts(detail({ chips: ['Widget'] }), undefined)).toMatchObject({ kind: 'Widget', codes: [] })
  })

  it('has no kind for a detail with no chip', () => {
    expect(heroFacts(detail({ chips: [] }), undefined)).toMatchObject({ kind: undefined, codes: [] })
  })

  it('says the site\'s score in its own words, and only when main sent one', () => {
    expect(heroFacts(detail(), undefined).score).toBeUndefined()
    expect(heroFacts(detail({ score: { level: 3, by: 'Attila' } }), undefined).score).toBe('Site\'s Web3 Score L3 · Attila')
  })

  it('is verified only when the tests that ran at install earn it', () => {
    expect(heroFacts(detail(), undefined).verified).toBe(false)
    expect(heroFacts(detail({ verification: { verified: false, words: 'Not checked' } }), undefined).verified).toBe(false)
    expect(heroFacts(detail({ verification: { verified: true, words: 'Verified implementation · 12 tests passed at install' } }), undefined).verified).toBe(true)
  })

  it('says a row came with the browser only when main says it records no count for that reason', () => {
    expect(heroFacts(detail(), undefined).cameWithBrowser).toBe(false)
    expect(heroFacts(detail({ verification: { verified: false, words: 'Not checked' } }), undefined).cameWithBrowser).toBe(false)
    expect(heroFacts(detail({ verification: { verified: false, words: 'Came with this browser', carried: true } }), undefined)).toMatchObject({ verified: false, cameWithBrowser: true })
  })

  it('links to the package\'s Info page by its name, with the title in the words', () => {
    expect(heroFacts(detail(), card('com.example.pricedesk', ['desk'])).partOf).toEqual({ words: 'Part of the Price desk package', path: '/integrations/package/com.example.pricedesk' })
    expect(heroFacts(detail(), undefined).partOf).toBeUndefined()
  })
})

describe('the colour behind the hero', () => {
  it('is the package\'s, as its card wears it, and one of the integration\'s own id when no package holds it', () => {
    expect(heroTint('desk', card('orivon.ipfs', ['desk']))).toBe(tintOf('orivon.ipfs'))
    expect(heroTint('desk', undefined)).toBe(tintOf('desk'))
  })
})

describe('where "All integrations of this kind" leads', () => {
  const listed = new Map<IntegrationType, unknown>([['network-node', {}], ['data-gathering', {}]])

  it('is the type\'s list, and Loading for the data-gathering rows', () => {
    expect(kindPlace('network-node', listed)).toEqual({ view: 'type', type: 'network-node' })
    expect(kindPlace('data-gathering', listed)).toEqual({ view: 'loading' })
  })

  it('is nowhere for a type the page does not list', () => {
    expect(kindPlace('search', listed)).toBeUndefined()
  })
})
