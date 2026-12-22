import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { FakeNode } from '../../../tests/fake-dom.js'
import { NODE_KIND_HEADINGS, runsOf } from '../model.js'
import { TYPES } from '../registry.js'
import type { IntegrationGroup, IntegrationRow, PageContext, Snapshot, TypeInfo } from '../types.js'
import { typeListView } from '../views/type-list.js'

function group (key: string, extra: Partial<IntegrationGroup> = {}): IntegrationGroup {
  return { type: 'network-node', key, kind: 'ordered', keepsDefault: false, heading: key, empty: false, servedBy: [], canGoBack: false, backWords: 'Back to built-in', ...extra }
}

function row (id: string, key: string, extra: Partial<IntegrationRow> = {}): IntegrationRow {
  return { id, key, type: 'network-node', name: id.toUpperCase(), builtIn: true, state: 'on', order: 0, isDefault: false, health: { status: 'working' }, privateWindows: true, ...extra }
}

describe('the words over each kind of node', () => {
  it('say Price, Network, Chain and Other nodes, in the casing of the page\'s other headings', () => {
    expect(NODE_KIND_HEADINGS).toEqual({ price: 'Price nodes', network: 'Network nodes', chain: 'Chain nodes', model: 'AI models', other: 'Other nodes' })
  })

  it('call the type\'s section Nodes, on its line in the index, its title and the row Settings searches', () => {
    expect(TYPES.find((info) => info.type === 'network-node')?.label).toBe('Nodes')
  })
})

describe('the runs of groups a list draws', () => {
  it('puts a heading over each run of groups of one kind, as main ordered them', () => {
    const runs = runsOf([
      group('BTC_PRICE_0_1', { nodeKind: 'price' }),
      group('ETH_PRICE_0_1', { nodeKind: 'price' }),
      group('IPFS_0_1', { nodeKind: 'network' }),
      group('ETH_NET_0_1', { nodeKind: 'chain' }),
      group('LLM_0_1', { nodeKind: 'other' })
    ])
    expect(runs.map((run) => [run.heading, run.groups.map((each) => each.key)])).toEqual([
      ['Price nodes', ['BTC_PRICE_0_1', 'ETH_PRICE_0_1']],
      ['Network nodes', ['IPFS_0_1']],
      ['Chain nodes', ['ETH_NET_0_1']],
      ['Other nodes', ['LLM_0_1']]
    ])
  })

  it('draws no heading for a kind with no group', () => {
    expect(runsOf([group('IPFS_0_1', { nodeKind: 'network' }), group('LLM_0_1', { nodeKind: 'other' })]).map((run) => run.heading)).toEqual(['Network nodes', 'Other nodes'])
  })

  it('draws no heading over the groups of a type that has no kinds, and no run is empty', () => {
    const runs = runsOf([group('browser', { type: 'tunnel' }), group('https://a.example', { type: 'tunnel' })])
    expect(runs).toHaveLength(1)
    expect(runs[0]).toMatchObject({ heading: null })
    expect(runs[0]?.groups).toHaveLength(2)
    expect(runsOf([])).toEqual([])
  })
})

describe('the list of Nodes', () => {
  beforeEach(() => {
    vi.stubGlobal('document', {
      createElement: (tag: string) => new FakeNode(tag),
      createElementNS: (_ns: string, tag: string) => new FakeNode(tag),
      createTextNode: (text: string) => { const node = new FakeNode('#text'); node.text = text; return node },
      addEventListener: () => {},
      removeEventListener: () => {}
    })
    vi.stubGlobal('window', { addEventListener: () => {}, removeEventListener: () => {} })
  })
  afterEach(() => {
    typeListView.leave?.()
    vi.unstubAllGlobals()
  })

  const INFO: TypeInfo = { type: 'network-node', label: 'Nodes', blurb: 'Nodes.' }

  function draw (shown: Snapshot): FakeNode {
    const root = new FakeNode('div')
    const ctx = { snapshot: shown, isPrivate: false, canFindOne: false, keepRows: false, announce: () => {}, say: () => {}, repaint: () => {}, refresh: () => {}, holdRedraws: () => () => {}, request: async () => ({ ok: true }), navigate: () => {} } as unknown as PageContext
    typeListView.render(root as unknown as HTMLElement, INFO, ctx, { view: 'type', type: 'network-node' })
    return root
  }

  const SNAPSHOT: Snapshot = {
    rows: [row('feed', 'BTC_PRICE_0_1'), row('ipfs', 'IPFS_0_1'), row('chain', 'ETH_NET_0_1'), row('mine', 'MYCOIN_0_1@x.eth', { builtIn: false })],
    groups: [
      group('BTC_PRICE_0_1', { nodeKind: 'price', heading: 'Bitcoin price · BTC_PRICE_0_1' }),
      group('IPFS_0_1', { nodeKind: 'network', heading: 'IPFS · IPFS_0_1' }),
      group('ETH_NET_0_1', { nodeKind: 'chain', heading: 'Ethereum network · ETH_NET_0_1' }),
      group('MYCOIN_0_1@x.eth', { nodeKind: 'other', heading: 'MYCOIN_0_1@x.eth' })
    ],
    gaps: []
  }

  it('reads each kind\'s heading, then the headings of its codes, in that order', () => {
    const heads = draw(SNAPSHOT).querySelectorAll('.group-head').map((head) => head.textContent)
    expect(heads).toEqual([
      'Price nodes', 'Bitcoin price · BTC_PRICE_0_1',
      'Network nodes', 'IPFS · IPFS_0_1',
      'Chain nodes', 'Ethereum network · ETH_NET_0_1',
      'Other nodes', 'MYCOIN_0_1@x.eth'
    ])
  })

  it('draws a code\'s group once, with its rows, under its kind', () => {
    const root = draw(SNAPSHOT)
    expect(root.querySelectorAll('.rows')).toHaveLength(4)
    expect(root.querySelectorAll('.irow')).toHaveLength(4)
  })

  it('puts a kind\'s heading in the first group of the kind, over that group\'s own heading, and no other group has one', () => {
    const sections = draw(SNAPSHOT).querySelectorAll('.group')
    expect(sections.map((section) => section.querySelectorAll('.group-head').map((head) => head.textContent))).toEqual([
      ['Price nodes', 'Bitcoin price · BTC_PRICE_0_1'],
      ['Network nodes', 'IPFS · IPFS_0_1'],
      ['Chain nodes', 'Ethereum network · ETH_NET_0_1'],
      ['Other nodes', 'MYCOIN_0_1@x.eth']
    ])
    const [price, network, chain, other] = SNAPSHOT.groups as [IntegrationGroup, IntegrationGroup, IntegrationGroup, IntegrationGroup]
    const twoOfAKind: Snapshot = { ...SNAPSHOT, groups: [price, network, group('SWARM_0_1', { nodeKind: 'network', heading: 'Swarm · SWARM_0_1' }), chain, other] }
    expect(draw(twoOfAKind).querySelectorAll('.group-head').map((head) => head.textContent)).toEqual([
      'Price nodes', 'Bitcoin price · BTC_PRICE_0_1',
      'Network nodes', 'IPFS · IPFS_0_1', 'Swarm · SWARM_0_1',
      'Chain nodes', 'Ethereum network · ETH_NET_0_1',
      'Other nodes', 'MYCOIN_0_1@x.eth'
    ])
  })

  it('draws no heading for a kind none of the groups has', () => {
    const shown: Snapshot = { ...SNAPSHOT, groups: SNAPSHOT.groups.filter((each) => each.nodeKind === 'network' || each.nodeKind === 'other') }
    expect(draw(shown).querySelectorAll('.group-head').map((head) => head.textContent)).toEqual(['Network nodes', 'IPFS · IPFS_0_1', 'Other nodes', 'MYCOIN_0_1@x.eth'])
  })

  it('draws a group main sent with no kind under no heading, as before', () => {
    const shown: Snapshot = { rows: [row('ipfs', 'IPFS_0_1')], groups: [group('IPFS_0_1', { heading: 'IPFS · IPFS_0_1' })], gaps: [] }
    expect(draw(shown).querySelectorAll('.group-head').map((head) => head.textContent)).toEqual(['IPFS · IPFS_0_1'])
  })
})
