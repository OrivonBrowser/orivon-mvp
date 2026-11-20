import { describe, expect, it } from 'vitest'
import { MAX_RESULTS, moveActive, searchIntegrations } from '../index-search.js'
import type { IntegrationRow, IntegrationType, PackageCard } from '../types.js'

const row = (id: string, type: IntegrationType, name: string, key: string, extra: Partial<IntegrationRow> = {}): IntegrationRow =>
  ({ id, key, type, name, builtIn: true, state: 'on', order: 1, isDefault: false, health: { status: 'working' }, privateWindows: false, ...extra })
const LABELS: Partial<Record<IntegrationType, string>> = { 'network-node': 'Network nodes', 'name-resolution': 'Name resolution', 'link-scheme': 'Link schemes', 'data-gathering': 'Loading', search: 'Search' }
const label = (type: IntegrationType): string => LABELS[type] ?? type
const pack = (name: string, title: string, ...entries: string[]): PackageCard =>
  ({ name, title, builtIn: true, verified: false, hasGui: false, members: entries.map((entry) => ({ type: 'network-node' as const, name: entry, entry })) })

const ROWS = [
  row('ipfs-node', 'network-node', 'Orivon\'s IPFS node', 'IPFS_0_1'),
  row('ipfs-node', 'network-node', 'Orivon\'s IPFS node', 'IPFS_0_2'),
  row('helios', 'network-node', 'Helios', 'ETH_NET_0_1'),
  row('ens', 'name-resolution', 'Orivon\'s ENS resolver', '.eth'),
  row('mail', 'link-scheme', 'Mail app', 'mailto'),
  row('engine', 'name-resolution', 'Orivon', '*', { engine: true }),
  row('ddg', 'search', 'DuckDuckGo', 'search')
]
const CARDS = [pack('orivon.ipfs', 'IPFS', 'ipfs-node'), pack('orivon.ethereum', 'Ethereum', 'helios'), pack('orivon.ens', 'ENS', 'ens')]
const find = (query: string): string[] => searchIntegrations(query, ROWS, CARDS, label).hits.map((hit) => hit.id)

describe('searchIntegrations', () => {
  it('finds an integration by its name, in any case', () => {
    expect(find('helios')).toEqual(['helios'])
    expect(find('DUCKDUCK')).toEqual(['ddg'])
  })

  it('finds it by the label of its type', () => {
    expect(find('link scheme')).toEqual(['mail'])
    expect(find('name resolution')).toEqual(['ens'])
  })

  it('finds it by a code, a namespace or a scheme it answers, and says which in the meta line', () => {
    expect(find('eth_net')).toEqual(['helios'])
    expect(find('.eth')).toEqual(['helios', 'ens'])
    const mail = searchIntegrations('mailto', ROWS, CARDS, label).hits[0]
    expect(mail?.meta).toBe('Link schemes \u00b7 mailto')
  })

  it('finds it by its package\'s name or title', () => {
    expect(find('orivon.ethereum')).toEqual(['helios'])
    expect(find('ethereum')).toEqual(['helios'])
    expect(find('ENS')).toContain('ens')
  })

  it('lists an integration once however many keys it answers, and finds it by any of them', () => {
    expect(find('ipfs')).toEqual(['ipfs-node'])
    expect(find('ipfs_0_2')).toEqual(['ipfs-node'])
  })

  it('needs every word of the query, in any order', () => {
    expect(find('ipfs node')).toEqual(['ipfs-node'])
    expect(find('node ipfs')).toEqual(['ipfs-node'])
    expect(find('ipfs helios')).toEqual([])
  })

  it('leaves out the engine row of a group of name resolvers', () => {
    expect(find('engine')).toEqual([])
    expect(searchIntegrations('orivon', ROWS, CARDS, label).hits.map((hit) => hit.id)).not.toContain('engine')
  })

  it('lists no result for an empty query or one of spaces', () => {
    expect(searchIntegrations('', ROWS, CARDS, label)).toEqual({ hits: [], more: 0 })
    expect(searchIntegrations('   ', ROWS, CARDS, label)).toEqual({ hits: [], more: 0 })
  })

  it('puts a name that starts with the query first, then one that holds it, then the rest, each in the registry\'s order', () => {
    const rows = [
      row('a', 'search', 'Bravely', 'k1'), row('b', 'network-node', 'Nodes by Brave', 'k2'), row('c', 'search', 'Brave Search', 'k3'), row('d', 'search', 'Other', 'brave'), row('e', 'search', 'Brave Two', 'k5')
    ]
    expect(searchIntegrations('brave', rows, [], label).hits.map((hit) => hit.id)).toEqual(['a', 'c', 'e', 'b', 'd'])
  })

  it('lists at most eight and counts the rest', () => {
    const rows = Array.from({ length: 11 }, (_, at) => row(`r${String(at)}`, 'search', `Engine ${String(at)}`, 'search'))
    const found = searchIntegrations('engine', rows, [], label)
    expect(found.hits).toHaveLength(MAX_RESULTS)
    expect(found.more).toBe(3)
    expect(searchIntegrations('engine 1', rows, [], label)).toMatchObject({ more: 0 })
  })

  it('opens the integration\'s own page: the path of its entry, the id written as one segment', () => {
    expect(searchIntegrations('mail', ROWS, CARDS, label).hits[0]?.path).toBe('/integrations/entry/mail')
    const odd = [row('https://site.example#feed', 'search', 'Odd', 'k')]
    expect(searchIntegrations('odd', odd, [], label).hits[0]?.path).toBe('/integrations/entry/https%3A%2F%2Fsite.example%23feed')
  })

  it('leaves the package out of the meta line for an integration that is in none', () => {
    expect(searchIntegrations('duck', ROWS, CARDS, label).hits[0]?.meta).toBe('Search')
    expect(searchIntegrations('helios', ROWS, CARDS, label).hits[0]?.meta).toBe('Network nodes \u00b7 Ethereum')
  })
})

describe('moveActive', () => {
  it('goes down from none to the first and up from none to the last, and loops at either end', () => {
    expect(moveActive(-1, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(0, 3, 'ArrowDown')).toBe(1)
    expect(moveActive(2, 3, 'ArrowDown')).toBe(0)
    expect(moveActive(-1, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(0, 3, 'ArrowUp')).toBe(2)
    expect(moveActive(2, 3, 'ArrowUp')).toBe(1)
  })

  it('goes to the ends on Home and End, and nowhere when there is nothing to go to', () => {
    expect(moveActive(1, 3, 'Home')).toBe(0)
    expect(moveActive(1, 3, 'End')).toBe(2)
    for (const key of ['ArrowDown', 'ArrowUp', 'Home', 'End'] as const) expect(moveActive(0, 0, key)).toBe(-1)
  })
})
