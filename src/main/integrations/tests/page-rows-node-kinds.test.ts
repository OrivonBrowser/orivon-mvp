import { describe, expect, it } from 'vitest'
import { pageList } from '../page-rows.js'
import type { ModuleFacts } from '../page-rows.js'
import { OTHER_ORIGIN, builtIn, installed, nodeDeclaration, resolverDeclaration, seeded } from './support.js'

// One module for each kind a network node may name, one that names none, one that is no network node, and the profile
// of a chain's module, which a group's key carries after the module's code.
const MODULES: readonly ModuleFacts[] = [
  { code: 'IPFS_0_1', title: 'IPFS', kind: 'network-node', nodeKind: 'network' },
  { code: 'LLM_0_1', title: 'Language model', kind: 'network-node', nodeKind: 'other' },
  { code: 'ETH_NET_0_1', title: 'Ethereum network', kind: 'network-node', nodeKind: 'chain', profiles: { READONLY: ['read'] } },
  { code: 'BTC_PRICE_0_1', title: 'Bitcoin price', description: 'The price of bitcoin in a fiat currency.', kind: 'network-node', nodeKind: 'price' },
  { code: 'UNSAID_0_1', title: 'Says nothing', kind: 'network-node' },
  { code: 'NAMES_0_1', title: 'Names', kind: 'name-resolution' }
]

const ENTRIES = seeded(
  builtIn('ens', 'name-resolution', '.eth'),
  installed(nodeDeclaration('mycoin', ['MYCOIN_0_1@x.eth']), 'MYCOIN_0_1@x.eth', OTHER_ORIGIN),
  installed(resolverDeclaration('sol', ['.sol']), '.sol')
)

const nodeGroups = (list: ReturnType<typeof pageList>): Array<[string, string | undefined]> =>
  list.groups.filter((group) => group.type === 'network-node').map((group) => [group.key, group.nodeKind])

describe('the groups of network nodes, under the kind of their code', () => {
  it('lists the groups of each kind together, in the order Price, Network, Chain, Other', () => {
    expect(nodeGroups(pageList(ENTRIES, MODULES)).map(([, kind]) => kind)).toEqual(['price', 'network', 'chain', 'chain', 'other', 'other', 'other'])
  })

  it('keeps the order its groups had inside a kind: the codes the registry holds rows of first, then the codes the browser knows', () => {
    expect(nodeGroups(pageList(ENTRIES, MODULES))).toEqual([
      ['BTC_PRICE_0_1', 'price'],
      ['IPFS_0_1', 'network'],
      ['ETH_NET_0_1', 'chain'],
      ['ETH_NET_0_1_READONLY', 'chain'],
      ['MYCOIN_0_1@x.eth', 'other'],
      ['LLM_0_1', 'other'],
      ['UNSAID_0_1', 'other']
    ])
  })

  it('reads a module that names no kind as Other, and so a code whose module is not known, such as an installed code', () => {
    const kinds = new Map(nodeGroups(pageList(ENTRIES, MODULES)))
    expect(kinds.get('UNSAID_0_1')).toBe('other')
    expect(kinds.get('MYCOIN_0_1@x.eth')).toBe('other')
  })

  it('reads the kind of a code with a profile from its module', () => {
    expect(new Map(nodeGroups(pageList(ENTRIES, MODULES))).get('ETH_NET_0_1_READONLY')).toBe('chain')
  })

  it('draws no kind for a group of another type, and leaves each of those where it was', () => {
    const list = pageList(ENTRIES, MODULES)
    const plain = pageList(ENTRIES, MODULES.map(({ nodeKind: _, ...module }) => module))
    expect(list.groups.filter((group) => group.type !== 'network-node').every((group) => !('nodeKind' in group))).toBe(true)
    // A group of a network node takes the place of a network node's group, so every other type keeps its places.
    expect(list.groups.map((group) => group.type === 'network-node' ? 'node' : `${group.type}:${group.key}`))
      .toEqual(plain.groups.map((group) => group.type === 'network-node' ? 'node' : `${group.type}:${group.key}`))
  })

  it('leaves the order alone when no module names a kind', () => {
    const plain = MODULES.map(({ nodeKind: _, ...module }) => module)
    expect(nodeGroups(pageList(ENTRIES, plain)).map(([key]) => key)).toEqual(['MYCOIN_0_1@x.eth', 'IPFS_0_1', 'LLM_0_1', 'ETH_NET_0_1', 'ETH_NET_0_1_READONLY', 'BTC_PRICE_0_1', 'UNSAID_0_1'])
  })

  it('moves the groups and no row: the rows keep the order the registry gave them, as the Health view reads them', () => {
    const rows = seeded(
      builtIn('llm', 'network-node', 'LLM_0_1'),
      builtIn('chainlink', 'network-node', 'BTC_PRICE_0_1'),
      builtIn('ipfs', 'network-node', 'IPFS_0_1')
    )
    const list = pageList(rows, MODULES)
    expect(list.rows.map((row) => row.key)).toEqual(['LLM_0_1', 'BTC_PRICE_0_1', 'IPFS_0_1'])
    expect(nodeGroups(list).slice(0, 3).map(([key]) => key)).toEqual(['BTC_PRICE_0_1', 'IPFS_0_1', 'ETH_NET_0_1'])
  })
})

describe('what the group of a network node says of its code', () => {
  const group = (list: ReturnType<typeof pageList>, key: string) => list.groups.find((each) => each.type === 'network-node' && each.key === key)

  it('names the code by its module\'s title and says what it serves in the module\'s words', () => {
    expect(group(pageList(ENTRIES, MODULES), 'BTC_PRICE_0_1')).toMatchObject({ title: 'Bitcoin price', serves: 'The price of bitcoin in a fiat currency.' })
  })

  it('names a code with a profile by its module, which serves the same', () => {
    expect(group(pageList(ENTRIES, [{ code: 'ETH_NET_0_1', title: 'Ethereum network', description: 'Read the chain.', kind: 'network-node', nodeKind: 'chain', profiles: { READONLY: ['read'] } }]), 'ETH_NET_0_1_READONLY'))
      .toMatchObject({ title: 'Ethereum network', serves: 'Read the chain.' })
  })

  it('says no words of a module that has none, and no title or words of a code no module of the browser holds', () => {
    const list = pageList(ENTRIES, MODULES)
    expect(group(list, 'IPFS_0_1')).toMatchObject({ title: 'IPFS' })
    expect(group(list, 'IPFS_0_1')).not.toHaveProperty('serves')
    expect(group(list, 'MYCOIN_0_1@x.eth')).not.toHaveProperty('title')
    expect(group(list, 'MYCOIN_0_1@x.eth')).not.toHaveProperty('serves')
  })

  it('says them on no group of another type', () => {
    expect(pageList(ENTRIES, MODULES).groups.filter((each) => each.type !== 'network-node').every((each) => !('title' in each) && !('serves' in each))).toBe(true)
  })
})
