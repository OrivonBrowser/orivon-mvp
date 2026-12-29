// The holdings reader of the popover: which of the person's addresses it asks a Crypto about, its cache and single flight, and the label each amount gets.
import { describe, expect, it, vi } from 'vitest'
import { MAX_ADDRESSES, allocateGroup, counterOf, emptyTriageState, takeUnusedIndex } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import type { Holding, NodeRead } from '../crypto-money.js'
import { CACHE_MS, DERIVE_WIDTH, FAILED_MS, createWalletHoldings, mainIndexes } from '../holdings.js'
import type { HoldingSource, HoldingsDeps, HoldingsQuery } from '../holdings.js'

/** A state with a separate group holding indexes 1 and 2 of Ethereum and Bitcoin. */
function withLowGroups (ids: readonly string[]): TriageState {
  return { ...emptyTriageState(), groups: [...emptyTriageState().groups, ...ids.map((id, at) => ({ id, label: id, indexes: { ETH_0_1: at + 1, BTC_0_1: at + 1 } }))] }
}

const node = (provider: string, over: Partial<NodeRead> = {}): NodeRead => ({ code: 'ETH_NET_0_1_READONLY', provider, proof: true, proven: false, ...over })

interface Given {
  readonly answer?: (asset: string, sources: readonly HoldingSource[]) => { readonly holdings?: readonly Holding[], readonly reads?: readonly NodeRead[], readonly failed?: true }
  readonly levels?: Readonly<Record<string, number>>
  readonly none?: true
}

function harness (given: Given = {}) {
  let now = 1_000_000
  const asked: Array<{ code: string, assets: readonly string[], addresses: string[] }> = []
  const derived: number[] = []
  let flying = 0
  let most = 0
  const answer: NonNullable<Given['answer']> = given.answer ?? ((asset, sources) => ({ holdings: [{ asset, units: BigInt(sources.length), proven: false }], reads: [node('n1')] }))
  const deps: HoldingsDeps = {
    money: (code) => given.none === true ? undefined : {
      by: { id: 'x#eth', name: 'Some Crypto' },
      holdings: async (sources, assets) => {
        asked.push({ code, assets, addresses: sources.map((source) => source.address) })
        const made = answer(assets[0] as string, sources)
        return made.failed === true ? { ok: false, reason: 'unavailable' } : { ok: true, value: { holdings: made.holdings ?? [], reads: made.reads ?? [] } }
      }
    },
    nodeName: (_code, id) => `node ${id}`,
    levelOf: (id) => given.levels?.[id] ?? null,
    now: () => now
  }
  const reader = createWalletHoldings(deps)
  const derive = async (index: number): Promise<HoldingSource> => {
    derived.push(index)
    most = Math.max(most, ++flying)
    await new Promise((resolve) => setImmediate(resolve))
    flying -= 1
    return { path: `m/${String(index)}`, address: `a${String(index)}` }
  }
  const query = (over: Partial<HoldingsQuery> & { readonly triage?: TriageState } = {}): HoldingsQuery => {
    const code = over.code ?? 'ETH_0_1'
    return { accountKey: 'acc', code, asset: 'ETH', indexes: mainIndexes(over.triage ?? emptyTriageState(), code), derive, ...over }
  }
  return { reader, query, asked, derived, most: () => most, pass: (ms: number) => { now += ms } }
}

describe('an address that was not read', () => {
  it('leaves the amount unread rather than summing the others, and the account is asked again later', async () => {
    const h = harness()
    let failing = true
    const derive = async (index: number): Promise<HoldingSource> => {
      if (failing && index === 1) throw new Error('not answered')
      return { path: `m/${String(index)}`, address: `a${String(index)}` }
    }
    await h.reader.read(h.query({ indexes: [0, 1, 2], derive }))
    expect(h.reader.peek(h.query()).balance).toEqual({ state: 'none' })
    expect(h.asked).toEqual([])
    failing = false
    h.pass(FAILED_MS)
    await h.reader.read(h.query({ indexes: [0, 1, 2], derive }))
    expect(h.asked[0]?.addresses).toEqual(['a0', 'a1', 'a2'])
  })
})

describe('the main indexes', () => {
  it('are the first twenty of a code, less every index a group other than the main one holds below them', () => {
    expect(mainIndexes(emptyTriageState(), 'ETH_0_1')).toHaveLength(MAX_ADDRESSES)
    const state = withLowGroups(['site-a', 'site-b'])
    expect(mainIndexes(state, 'ETH_0_1')).toEqual([0, ...Array.from({ length: 17 }, (_, at) => at + 3)])
    expect(mainIndexes(state, 'BTC_0_1')).toHaveLength(MAX_ADDRESSES - 2)
  })

  it('stay twenty when a separate group lives past them', () => {
    const state: TriageState = { ...emptyTriageState(), groups: [...emptyTriageState().groups, { id: 'far', label: 'Far', indexes: { ETH_0_1: 400 } }] }
    expect(mainIndexes(state, 'ETH_0_1')).toHaveLength(MAX_ADDRESSES)
  })

  it('stay twenty after separate groups are allocated, because their indexes start past the burst', () => {
    let state: TriageState = emptyTriageState()
    for (const id of ['site-a', 'site-b']) {
      const made = allocateGroup(state, { id, label: id, codes: ['ETH_0_1', 'BTC_0_1'] })
      if (!made.ok) throw new Error(made.reason)
      state = made.state
    }
    expect(mainIndexes(state, 'ETH_0_1')).toEqual(Array.from({ length: MAX_ADDRESSES }, (_, at) => at))
  })
})

/** A state whose counter stood at `last` when an index was taken for the person's own receiving, so the index taken is `last`. */
function withOwn (code: 'BTC_0_1', last: number): TriageState {
  const taken = takeUnusedIndex({ ...emptyTriageState(), next: { [code]: last } }, code)
  if (!taken.ok) throw new Error(taken.reason)
  expect(counterOf(taken.state, code) - 1).toBe(last)
  return taken.state
}

/** A state with `count` indexes taken for the person's own receiving, the first at the end of the main range. */
function withManyOwn (code: 'BTC_0_1', count: number): TriageState {
  let state: TriageState = { ...emptyTriageState(), next: { [code]: MAX_ADDRESSES } }
  for (let taken = 0; taken < count; taken++) {
    const made = takeUnusedIndex(state, code)
    if (!made.ok) throw new Error(made.reason)
    state = made.state
  }
  return state
}

describe('the own indexes', () => {
  it('follow the main range, and the address of a separate group allocated after them is not among them', () => {
    const made = allocateGroup(withOwn('BTC_0_1', 25), { id: 'site', label: 'site', codes: ['BTC_0_1'] })
    if (!made.ok) throw new Error(made.reason)
    expect(mainIndexes(made.state, 'BTC_0_1')).toEqual([...Array.from({ length: MAX_ADDRESSES }, (_, at) => at), 25])
    expect(mainIndexes(made.state, 'ETH_0_1')).toHaveLength(MAX_ADDRESSES)
  })

  it('count once when they lie in the main range, and not at all when a separate group holds the index', () => {
    expect(mainIndexes(withOwn('BTC_0_1', 4), 'BTC_0_1')).toHaveLength(MAX_ADDRESSES)
    const base = withOwn('BTC_0_1', 25)
    const grouped: TriageState = { ...base, groups: [...base.groups, { id: 'odd', label: 'odd', indexes: { BTC_0_1: 25 } }] }
    expect(mainIndexes(grouped, 'BTC_0_1')).toHaveLength(MAX_ADDRESSES)
  })
})

describe('reading a holding', () => {
  it('asks one asset a call, about every main address, and none of a separate group', async () => {
    const h = harness()
    await h.reader.read(h.query({ triage: withLowGroups(['site-a', 'site-b']) }))
    expect(h.asked).toHaveLength(1)
    expect(h.asked[0]?.assets).toEqual(['ETH'])
    expect(h.asked[0]?.addresses).toHaveLength(MAX_ADDRESSES - 2)
    for (const index of [1, 2]) expect(h.asked[0]?.addresses).not.toContain(`a${String(index)}`)
    expect(h.derived.filter((index) => index === 1 || index === 2)).toEqual([])
  })

  it('asks the Account for a few keys at once, and once for the assets of one coin', async () => {
    const h = harness()
    await Promise.all([h.reader.read(h.query()), h.reader.read(h.query({ asset: 'ETH@sepolia' }))])
    expect(h.most()).toBeLessThanOrEqual(DERIVE_WIDTH)
    expect(h.derived).toHaveLength(MAX_ADDRESSES)
  })

  it('calls an amount verified only when the Crypto says it proved it, and labels any other with the node that answered and its level', async () => {
    const proven = harness({ answer: (asset) => ({ holdings: [{ asset, units: 5n, proven: true }], reads: [node('n1', { proven: true })] }) })
    await proven.reader.read(proven.query())
    expect(proven.reader.peek(proven.query()).balance).toEqual({ state: 'ready', units: 5n, badge: { kind: 'verified' } })
    const named = harness({ levels: { n1: 3 } })
    await named.reader.read(named.query())
    expect(named.reader.peek(named.query()).balance).toMatchObject({ badge: { kind: 'node', name: 'node n1', level: 3 } })
  })

  it('labels a sum several nodes answered with the lowest rated of them, and one no node was seen for with the Crypto', async () => {
    const mixed = harness({ levels: { good: 4, poor: 1 }, answer: (asset) => ({ holdings: [{ asset, units: 1n, proven: false }], reads: [node('good'), node('poor')] }) })
    await mixed.reader.read(mixed.query())
    expect(mixed.reader.peek(mixed.query()).balance).toMatchObject({ badge: { name: 'node poor', level: 1 } })
    const unseen = harness({ answer: (asset) => ({ holdings: [{ asset, units: 1n, proven: false }] }) })
    await unseen.reader.read(unseen.query())
    expect(unseen.reader.peek(unseen.query()).balance).toMatchObject({ badge: { name: 'Some Crypto', level: null } })
  })

  it.each([
    ['the Crypto cannot answer', { answer: () => ({ failed: true as const }) }],
    ['the answer leaves the asset out', { answer: () => ({ holdings: [] }) }],
    ['no Crypto is active', { none: true as const }]
  ])('says none, never a zero, when %s, and does not ask again for a moment', async (_why, given: Given) => {
    const h = harness(given)
    await h.reader.read(h.query())
    expect(h.reader.peek(h.query()).balance).toEqual({ state: 'none' })
    const before = h.asked.length
    await h.reader.read(h.query())
    expect(h.asked).toHaveLength(before)
    h.pass(FAILED_MS)
    expect(h.reader.peek(h.query()).balance).toEqual({ state: 'pending' })
  })

  it('asks no Crypto about an account that spells no address, and asks the account again at the next read', async () => {
    const h = harness()
    const derive = vi.fn(async () => null)
    await h.reader.read(h.query({ derive }))
    expect(h.asked).toEqual([])
    h.pass(FAILED_MS)
    await h.reader.read(h.query({ derive }))
    expect(derive).toHaveBeenCalledTimes(MAX_ADDRESSES * 2)
  })

  it('joins a read in flight, serves the cache for thirty seconds and keeps a line for each account and asset', async () => {
    const h = harness()
    await Promise.all([h.reader.read(h.query()), h.reader.read(h.query())])
    expect(h.asked).toHaveLength(1)
    h.pass(CACHE_MS - 1)
    await h.reader.read(h.query())
    expect(h.asked).toHaveLength(1)
    await h.reader.read(h.query({ accountKey: 'other' }))
    await h.reader.read(h.query({ code: 'BTC_0_1', asset: 'BTC' }))
    expect(h.asked).toHaveLength(3)
    h.pass(1)
    await h.reader.read(h.query())
    expect(h.asked).toHaveLength(4)
  })

  it('tells what is known without reading, passes on the price and tells its listeners when an answer lands', async () => {
    const h = harness({ answer: (asset) => ({ holdings: [{ asset, units: 2n, proven: false, usd: '3000' }] }) })
    const heard = vi.fn()
    const stop = h.reader.onChange(heard)
    expect(h.reader.peek(h.query())).toEqual({ balance: { state: 'pending' } })
    expect(h.asked).toEqual([])
    await h.reader.read(h.query())
    expect(h.reader.peek(h.query())).toMatchObject({ usd: '3000' })
    expect(heard).toHaveBeenCalledTimes(1)
    stop()
    await h.reader.read(h.query({ asset: 'ETH@sepolia' }))
    expect(heard).toHaveBeenCalledTimes(1)
  })

  it('adds the address taken for the person\'s own receiving at index 25, past the main ones', async () => {
    const h = harness()
    await h.reader.read(h.query({ code: 'BTC_0_1', asset: 'BTC', triage: withOwn('BTC_0_1', 25) }))
    expect(h.asked[0]?.addresses).toContain('a25')
    expect(h.asked[0]?.addresses).toHaveLength(MAX_ADDRESSES + 1)
  })
})
