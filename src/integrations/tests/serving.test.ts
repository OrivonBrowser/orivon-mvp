import { describe, expect, it } from 'vitest'
import { onePerIntegration, servingRows } from '../serving.js'
import { builtIn, installed, installedId, nodeDeclaration, seeded } from './fixtures.js'

const helios = builtIn('helios', 'network-node', 'ETH_NET_0_1_READONLY', { name: 'Helios', provides: ['ETH_NET_0_1_READONLY', 'ETH_NET_0_1'] })
const esplora = builtIn('esplora', 'network-node', 'BTC_NET_0_1', { name: 'Esplora', provides: ['BTC_NET_0_1'] })
const names = (rows: readonly { readonly name: string }[]): string[] => rows.map((row) => row.name)

describe('servingRows', () => {
  it('serves a code by the rule of the router: a code with no profile serves the codes that name one, a profile serves only itself', () => {
    const entries = seeded(helios, esplora)
    expect(names(servingRows(entries, 'ETH_NET_0_1'))).toEqual(['Helios'])
    expect(names(servingRows(entries, 'ETH_NET_0_1_READONLY'))).toEqual(['Helios'])
    expect(names(servingRows(entries, 'BTC_NET_0_1_READONLY'))).toEqual(['Esplora'])
    expect(names(servingRows(entries, 'BTC_NET_0_1'))).toEqual(['Esplora'])
    expect(servingRows(seeded(builtIn('read', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] })), 'ETH_NET_0_1')).toEqual([])
  })

  it('serves nothing of another module, another major, or a code that is not one', () => {
    const entries = seeded(helios)
    expect(servingRows(entries, 'BTC_NET_0_1')).toEqual([])
    expect(servingRows(entries, 'ETH_NET_1_0')).toEqual([])
    expect(servingRows(entries, '.eth')).toEqual([])
  })

  it('serves nothing from a row that is off, one that asks, or one the filter names', () => {
    const entries = seeded(helios, esplora)
    expect(servingRows(entries.map((row) => ({ ...row, state: 'off' as const })), 'ETH_NET_0_1')).toEqual([])
    expect(servingRows(entries.map((row) => ({ ...row, state: 'ask' as const })), 'ETH_NET_0_1')).toEqual([])
    expect(servingRows(entries, 'ETH_NET_0_1', { revoked: (row) => row.id === 'builtin:helios' })).toEqual([])
    expect(servingRows(entries, 'ETH_NET_0_1', { skipped: (row) => row.id === 'builtin:helios' })).toEqual([])
    expect(names(servingRows(entries, 'BTC_NET_0_1', { revoked: (row) => row.id === 'builtin:helios' }))).toEqual(['Esplora'])
  })

  it('serves an installed node by its pinned declaration, and lists the rows in the person\'s order across keys', () => {
    const entries = seeded(helios, installed(nodeDeclaration('mine', ['ETH_NET_0_1']), 'ETH_NET_0_1'))
    expect(servingRows(entries, 'ETH_NET_0_1').map((row) => row.id)).toEqual(['builtin:helios', installedId('mine')])
    const moved = entries.map((row) => row.id === installedId('mine') ? { ...row, order: -1 } : row)
    expect(servingRows(moved, 'ETH_NET_0_1').map((row) => row.id)).toEqual([installedId('mine'), 'builtin:helios'])
  })
})

describe('onePerIntegration', () => {
  it('keeps the first row of an integration stored under several keys', () => {
    const both = nodeDeclaration('both', ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'])
    const entries = seeded(installed(both, 'ETH_PRICE_0_1'), installed(both, 'BTC_PRICE_0_1'), helios)
    const rows = servingRows(entries, 'BTC_PRICE_0_1')
    expect(rows).toHaveLength(2)
    expect(onePerIntegration(rows).map((row) => [row.id, row.key])).toEqual([[installedId('both'), 'ETH_PRICE_0_1']])
  })
})
