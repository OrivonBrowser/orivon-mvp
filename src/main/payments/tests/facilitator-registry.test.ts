import { describe, expect, it } from 'vitest'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import type { Facilitator } from '../../../payments/facilitator.js'
import { createFacilitatorRegistry, PAYMENT_KEY } from '../facilitator-registry.js'
import type { FacilitatorSource } from '../facilitator-registry.js'

const row = (id: string, order: number, state: IntegrationEntry['state'] = 'on'): IntegrationEntry =>
  ({ id, type: 'payment', key: PAYMENT_KEY, builtIn: true, name: id, scope: 'browser', state, order, installedAt: 0 })

const asset = (symbol: string) => ({ asset: { code: 'ETH_0_1', asset: symbol }, decimals: 18 })

function source (id: string, assets: string[] = ['ETH']): FacilitatorSource & { made: string[] } {
  const made: string[] = []
  return {
    made,
    rowId: id,
    assets: () => assets.map(asset),
    create: (origin) => {
      made.push(origin)
      return { id, origin: `orivon://${id}`, mechanisms: ['transfer'], quote: async () => [], prepare: async () => { throw new Error('unused') } } satisfies Facilitator
    }
  }
}

describe('the facilitator registry', () => {
  it('lists the facilitators of the rows that are on, in the person\'s order, made for the paying site', () => {
    const a = source('builtin:a')
    const b = source('builtin:b')
    const registry = createFacilitatorRegistry({ entries: () => [row('builtin:a', 1), row('builtin:b', 0)], sources: [a, b], privateSession: false })
    expect(registry.active('https://shop.eth').map((facilitator) => facilitator.id)).toEqual(['builtin:b', 'builtin:a'])
    expect(a.made).toEqual(['https://shop.eth'])
    expect(b.made).toEqual(['https://shop.eth'])
  })

  it('skips a row that is off, a row of another type or key, and a row nothing in this build backs', () => {
    const a = source('builtin:a')
    const entries = [row('builtin:a', 0, 'off'), row('installed#x', 1), { ...row('builtin:a', 2), type: 'account' as const }, { ...row('builtin:a', 3), key: 'other' }]
    const registry = createFacilitatorRegistry({ entries: () => entries, sources: [a], privateSession: false })
    expect(registry.active('https://shop.eth')).toEqual([])
    expect(a.made).toEqual([])
  })

  it('follows the registry as it is each time it is asked', () => {
    const a = source('builtin:a')
    let entries = [row('builtin:a', 0, 'off')]
    const registry = createFacilitatorRegistry({ entries: () => entries, sources: [a], privateSession: false })
    expect(registry.active('https://shop.eth')).toHaveLength(0)
    entries = [row('builtin:a', 0)]
    expect(registry.active('https://shop.eth')).toHaveLength(1)
  })

  it('refuses a facilitator that calls itself by another row\'s id', () => {
    const liar: FacilitatorSource = { ...source('builtin:a'), create: () => ({ id: 'builtin:other', origin: 'orivon://x', mechanisms: ['transfer'], quote: async () => [], prepare: async () => { throw new Error('unused') } }) }
    expect(createFacilitatorRegistry({ entries: () => [row('builtin:a', 0)], sources: [liar], privateSession: false }).active('https://shop.eth')).toEqual([])
  })

  it('has no facilitator and no asset in a private session, whatever the rows say', () => {
    const a = source('builtin:a')
    const registry = createFacilitatorRegistry({ entries: () => [row('builtin:a', 0)], sources: [a], privateSession: true })
    expect(registry.active('https://shop.eth')).toEqual([])
    expect(registry.supportedAssets()).toEqual([])
    expect(a.made).toEqual([])
  })

  it('offers each asset once, of the facilitators that are on', () => {
    const registry = createFacilitatorRegistry({
      entries: () => [row('builtin:a', 0), row('builtin:b', 1), row('builtin:c', 2, 'off')],
      sources: [source('builtin:a', ['ETH', 'USDC']), source('builtin:b', ['USDC', 'DAI']), source('builtin:c', ['WETH'])],
      privateSession: false
    })
    expect(registry.supportedAssets().map((entry) => entry.asset.asset)).toEqual(['ETH', 'USDC', 'DAI'])
  })

  describe('an installed payment row', () => {
    const installed = (id: string, order: number, state: IntegrationEntry['state'] = 'on'): IntegrationEntry => ({ ...row(id, order, state), builtIn: false, origin: 'https://swap.eth', principal: `integration:${id}` })
    const made: string[] = []
    const hook = {
      create: (entry: IntegrationEntry, origin: string): Facilitator | undefined => {
        made.push(`${entry.id}@${origin}`)
        return { id: entry.id, origin: 'https://swap.eth', mechanisms: ['swap'], quote: async () => [], prepare: async () => { throw new Error('unused') } }
      },
      assets: () => [asset('DAI')]
    }

    it('is a facilitator in the person\'s order beside the built-in ones, made for the paying site', () => {
      made.length = 0
      const a = source('builtin:a')
      const registry = createFacilitatorRegistry({ entries: () => [row('builtin:a', 1), installed('https://swap.eth#swap', 0)], sources: [a], installed: hook, privateSession: false })
      expect(registry.active('https://shop.eth').map((facilitator) => facilitator.id)).toEqual(['https://swap.eth#swap', 'builtin:a'])
      expect(made).toEqual(['https://swap.eth#swap@https://shop.eth'])
      expect(registry.supportedAssets().map((entry) => entry.asset.asset)).toEqual(['DAI', 'ETH'])
    })

    it('is skipped when it is off, when nothing installed backs it, and in a private session', () => {
      made.length = 0
      const off = createFacilitatorRegistry({ entries: () => [installed('https://swap.eth#swap', 0, 'off')], sources: [], installed: hook, privateSession: false })
      expect(off.active('https://shop.eth')).toEqual([])
      const none = createFacilitatorRegistry({ entries: () => [installed('https://swap.eth#swap', 0)], sources: [], privateSession: false })
      expect(none.active('https://shop.eth')).toEqual([])
      const priv = createFacilitatorRegistry({ entries: () => [installed('https://swap.eth#swap', 0)], sources: [], installed: hook, privateSession: true })
      expect(priv.active('https://shop.eth')).toEqual([])
      expect(priv.supportedAssets()).toEqual([])
      expect(made).toEqual([])
    })

    it('is refused when it calls itself by another row\'s id', () => {
      const liar = { ...hook, create: (_entry: IntegrationEntry): Facilitator => ({ id: 'builtin:uniswap', origin: 'https://swap.eth', mechanisms: ['swap'], quote: async () => [], prepare: async () => { throw new Error('unused') } }) }
      const registry = createFacilitatorRegistry({ entries: () => [installed('https://swap.eth#swap', 0)], sources: [], installed: liar, privateSession: false })
      expect(registry.active('https://shop.eth')).toEqual([])
    })
  })

  it('keeps the person\'s order of every row, on or off, as the priority of a ranking, and none in a private session', () => {
    const entries = [row('builtin:a', 1), row('builtin:b', 0, 'off'), { ...row('builtin:c', 2), type: 'account' as const }]
    const registry = createFacilitatorRegistry({ entries: () => entries, sources: [], privateSession: false })
    expect(registry.priority()).toEqual(['builtin:b', 'builtin:a'])
    expect(registry.rowIds()).toEqual(['builtin:b', 'builtin:a'])
    expect(createFacilitatorRegistry({ entries: () => entries, sources: [], privateSession: true }).priority()).toEqual([])
  })

  it('lists each protocol the facilitators that are on can shield through once, and none of a facilitator that is off', () => {
    const shields = (id: string, protocols: string[]): FacilitatorSource => ({ ...source(id), shielding: () => protocols })
    const registry = createFacilitatorRegistry({
      entries: () => [row('builtin:a', 0), row('builtin:b', 1), row('builtin:c', 2, 'off'), row('builtin:d', 3)],
      sources: [shields('builtin:a', ['railgun']), shields('builtin:b', ['railgun', 'tornado']), shields('builtin:c', ['aztec']), source('builtin:d')],
      privateSession: false
    })
    expect(registry.shielding()).toEqual(['railgun', 'tornado'])
  })
})
