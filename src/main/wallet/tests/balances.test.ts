import { describe, expect, it, vi } from 'vitest'
import { MAX_ADDRESSES, allocateGroup, counterOf, emptyTriageState, takeUnusedIndex } from '../../../wallet/address-groups.js'
import type { TriageState } from '../../../wallet/address-groups.js'
import type { CallTicket, TrackedCallInfo } from '../../standards/call-tracker.js'
import type { ProvenRead } from '../../standards/builtin-providers/eth-net.js'
import { CACHE_MS, FAILED_MS, READ_WIDTH, createWalletBalances, mainIndexes } from '../balances.js'
import type { BalanceDeps, BalanceQuery, BalanceSnapshot, CryptoCode, NodeRef } from '../balances.js'

const LIGHT_CLIENT = 'builtin-ethereum'
const BTC_NODE = 'builtin-btc-node'
const THIRD = 'third-party-node'

const addressOf = (code: CryptoCode, index: number): string => code === 'ETH_0_1' ? `0xeth${String(index)}` : `btc${String(index)}`
const indexOfAddress = (address: string): number => Number(/\d+$/.exec(address)?.[0])
const hex = (value: number): string => `0x${value.toString(16)}`

interface Harness {
  readonly balances: ReturnType<typeof createWalletBalances>
  readonly routed: Array<{ principal: string, code: string, fn: string, args: readonly unknown[], options: { provider?: string, onBehalfOf?: string } }>
  readonly proven: Array<{ fn: string, args: readonly unknown[], network?: string, caller: string, onBehalfOf?: string }>
  readonly tickets: Array<{ info: TrackedCallInfo, ended: boolean }>
  readonly derived: Array<[CryptoCode, number]>
  readonly clock: { now: number }
  query: (overrides?: Partial<BalanceQuery>) => BalanceQuery
}

interface Options {
  readonly eth?: readonly NodeRef[]
  readonly btc?: readonly NodeRef[]
  readonly lightClient?: (address: string, calls: number) => Promise<ProvenRead>
  readonly route?: (code: string, fn: string, args: readonly unknown[], provider: string | undefined, calls: number) => Promise<unknown>
  readonly levels?: Readonly<Record<string, number>>
  readonly price?: (code: string) => Promise<unknown>
}

function harness (options: Options = {}): Harness {
  const clock = { now: 1_000_000 }
  const routed: Harness['routed'] = []
  const proven: Harness['proven'] = []
  const tickets: Harness['tickets'] = []
  const derived: Array<[CryptoCode, number]> = []
  const eth = options.eth ?? [{ id: LIGHT_CLIENT, name: 'Orivon light client' }]
  const btc = options.btc ?? [{ id: BTC_NODE, name: 'mempool.space (Bitcoin)' }]
  const deps: BalanceDeps = {
    nodesFor: (code) => code === 'ETH_NET_0_1' ? eth : btc,
    lightClientId: LIGHT_CLIENT,
    callInternal: (async (principal: string, code: string, fn: string, args: readonly unknown[], callOptions: { provider?: string, onBehalfOf?: string }) => {
      routed.push({ principal, code, fn, args, options: callOptions })
      if (fn === 'price') return options.price !== undefined ? await options.price(code) : code === 'ETH_PRICE_0_1' ? { price: '3000.50', at: 1, sources: 1 } : { price: '60000', at: 1, sources: 1 }
      const calls = routed.filter((call) => call.fn === fn).length
      if (options.route !== undefined) return await options.route(code, fn, args, callOptions.provider, calls)
      const index = indexOfAddress(args[0] as string)
      return fn === 'getBalance' ? hex(index + 1) : [{ txid: 'a', index: 0, sats: index + 1, height: 1 }]
    }) as BalanceDeps['callInternal'],
    provenRead: async (fn, args, readOptions) => {
      proven.push({ fn, args, caller: readOptions.caller, ...(readOptions.onBehalfOf === undefined ? {} : { onBehalfOf: readOptions.onBehalfOf }), ...(readOptions.network === undefined ? {} : { network: readOptions.network }) })
      if (options.lightClient !== undefined) return await options.lightClient(args[0] as string, proven.length)
      return { value: hex(indexOfAddress(args[0] as string) + 1), proven: true, block: 7 }
    },
    levelOf: (id) => options.levels?.[id] ?? null,
    track: (info) => {
      const entry = { info, ended: false }
      tickets.push(entry)
      const ticket: CallTicket = { id: tickets.length, end: () => { entry.ended = true } }
      return ticket
    },
    waitWords: () => 'Asking the node',
    now: () => clock.now
  }
  const balances = createWalletBalances(deps)
  return {
    balances, routed, proven, tickets, derived, clock,
    query: (overrides = {}) => ({
      principal: 'internal:wallet',
      accountKey: 'builtin:orivon-mnemonic\nmain',
      network: 'mainnet',
      triage: emptyTriageState(),
      derive: async (code, index) => { derived.push([code, index]); return addressOf(code, index) },
      ...overrides
    })
  }
}

const sumTo = (count: number): bigint => BigInt((count * (count + 1)) / 2)

/** A state a group below the burst range can only come from: a store written before separate groups started past it. */
const withLowGroups = (ids: readonly string[]): TriageState => {
  const base = emptyTriageState()
  return {
    ...base,
    groups: [{ ...base.groups[0] as TriageState['groups'][number], indexes: { ETH_0_1: 0, BTC_0_1: 0 } }, ...ids.map((id, at) => ({ id, label: id, indexes: { ETH_0_1: at + 1, BTC_0_1: at + 1 } }))],
    next: { ETH_0_1: ids.length + 1, BTC_0_1: ids.length + 1 }
  }
}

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

describe('reading balances', () => {
  it('adds up the coins at an address taken for the person\'s own receiving at index 25, which lies past the twenty main addresses', async () => {
    const h = harness()
    const triage = withOwn('BTC_0_1', 25)
    const snapshot = await h.balances.read(h.query({ triage }))
    expect(h.derived.filter(([code]) => code === 'BTC_0_1').map(([, index]) => index)).toContain(25)
    expect(snapshot.bitcoin).toMatchObject({ state: 'ready', units: sumTo(MAX_ADDRESSES) + 26n })
    expect(h.routed.filter((call) => call.fn === 'getUTXOs').map((call) => call.args[0])).toContain('btc25')
  })


  it('reads only the chains it is asked for: with Bitcoin left out, no address of that chain is spelled or asked and no price is, however many were taken for refunds', async () => {
    const triage = withManyOwn('BTC_0_1', 40)
    const everything = harness()
    await everything.balances.read(everything.query({ triage, tokens: true }))
    expect(everything.routed.filter((call) => call.fn === 'getUTXOs')).toHaveLength(MAX_ADDRESSES + 40)

    const h = harness()
    const snapshot = await h.balances.read(h.query({ triage, tokens: true, chains: ['ethereum'] }))
    expect(snapshot.ethereum.state).toBe('ready')
    expect(snapshot.bitcoin).toEqual({ state: 'pending' })
    expect(h.derived.filter(([code]) => code === 'BTC_0_1')).toEqual([])
    expect(h.routed.filter((call) => call.code.startsWith('BTC'))).toEqual([])
  })

  it('makes one Ethereum burst of a popover read and a holdings read of Ethereum alone made together, whichever began first, and gives the popover its Bitcoin', async () => {
    for (const holdingsFirst of [true, false]) {
      const h = harness()
      const triage = withManyOwn('BTC_0_1', 40)
      const popover = (): Promise<BalanceSnapshot> => h.balances.read(h.query({ triage }))
      const holdings = (): Promise<BalanceSnapshot> => h.balances.read(h.query({ triage, tokens: true, chains: ['ethereum'] }))
      const [first, second] = await Promise.all(holdingsFirst ? [holdings(), popover()] : [popover(), holdings()])
      expect((holdingsFirst ? second : first)?.bitcoin.state).toBe('ready')
      expect(h.proven.filter((call) => call.fn === 'getBalance')).toHaveLength(MAX_ADDRESSES)
      expect(h.routed.filter((call) => call.fn === 'getUTXOs')).toHaveLength(MAX_ADDRESSES + 40)
    }
  })

  it('asks as the internal principal it is given and shows the built-in read to the tracker under it', async () => {
    const h = harness()
    const snapshot = await h.balances.read(h.query())
    expect(snapshot.bitcoin.state).toBe('ready')
    expect(h.routed.every((call) => call.principal === 'internal:wallet')).toBe(true)
    expect(h.proven.every((call) => call.caller === 'internal:wallet' && call.onBehalfOf === undefined)).toBe(true)
    expect(h.tickets).toHaveLength(1)
    expect(h.tickets[0]).toEqual({ info: { caller: 'internal:wallet', code: 'ETH_NET_0_1_READONLY', waitWords: 'Asking the node' }, ended: true })
  })

  it('adds up the twenty main addresses of each chain and calls an answer verified only when the light client proved every one', async () => {
    const h = harness()
    const snapshot = await h.balances.read(h.query())
    expect(snapshot.ethereum).toEqual({ state: 'ready', units: sumTo(MAX_ADDRESSES), badge: { kind: 'verified' } })
    expect(snapshot.bitcoin).toEqual({ state: 'ready', units: sumTo(MAX_ADDRESSES), badge: { kind: 'node', name: 'mempool.space (Bitcoin)', level: null } })
    expect(h.proven).toHaveLength(MAX_ADDRESSES)
    expect(h.routed.filter((call) => call.fn === 'getUTXOs')).toHaveLength(MAX_ADDRESSES)
  })

  it('never calls an answer verified when one address was not proven, and shows the node\'s own level', async () => {
    const h = harness({
      levels: { [LIGHT_CLIENT]: 2 },
      lightClient: async (address) => ({ value: hex(1), proven: address !== addressOf('ETH_0_1', 7) })
    })
    const snapshot = await h.balances.read(h.query())
    expect(snapshot.ethereum).toMatchObject({ state: 'ready', badge: { kind: 'node', name: 'Orivon light client', level: 2 } })
  })

  it('does not take a node lower in the order for the first: the label is the node that answered', async () => {
    const h = harness({
      eth: [{ id: LIGHT_CLIENT, name: 'Orivon light client' }, { id: THIRD, name: 'My own node' }],
      levels: { [LIGHT_CLIENT]: 2, [THIRD]: 3 },
      lightClient: async () => { throw Object.assign(new Error('syncing'), { code: 'unavailable' }) }
    })
    const snapshot = await h.balances.read(h.query())
    expect(snapshot.ethereum).toEqual({ state: 'ready', units: sumTo(MAX_ADDRESSES), badge: { kind: 'node', name: 'My own node', level: 3 } })
    // The light client was found unable by one read, and every other read went to the node that answered, named.
    expect(h.proven).toHaveLength(1)
    const ethereumReads = h.routed.filter((call) => call.fn === 'getBalance')
    expect(ethereumReads).toHaveLength(MAX_ADDRESSES)
    expect(ethereumReads.every((call) => call.options.provider === THIRD)).toBe(true)
  })

  it('says none when no node of the person\'s could answer, and does not ask them again for a moment', async () => {
    const h = harness({ eth: [{ id: THIRD, name: 'My own node' }], route: async (_code, fn) => { if (fn === 'getBalance') throw new Error('down'); return [] } })
    const first = await h.balances.read(h.query())
    expect(first.ethereum).toEqual({ state: 'none' })
    h.clock.now += FAILED_MS - 1
    expect((await h.balances.read(h.query())).ethereum).toEqual({ state: 'none' })
    expect(h.routed.filter((call) => call.fn === 'getBalance')).toHaveLength(1)
    h.clock.now += 1
    await h.balances.read(h.query())
    expect(h.routed.filter((call) => call.fn === 'getBalance')).toHaveLength(2)
  })

  it('asks the node about none of the addresses of a separate group, on any list, and says how many it sent', async () => {
    const triage = withLowGroups(['site-a', 'site-b'])
    const h = harness()
    const snapshot = await h.balances.read(h.query({ triage }))
    const asked = [...h.proven.map((call) => call.args[0] as string), ...h.routed.filter((call) => call.fn === 'getUTXOs').map((call) => call.args[0] as string)]
    for (const index of [1, 2]) {
      expect(asked).not.toContain(addressOf('ETH_0_1', index))
      expect(asked).not.toContain(addressOf('BTC_0_1', index))
    }
    expect(h.derived.filter(([, index]) => index === 1 || index === 2)).toEqual([])
    expect(h.proven).toHaveLength(MAX_ADDRESSES - 2)
    // The balance counts main addresses only: 1 + 4 + 5 + ... + 20.
    expect(snapshot.ethereum).toMatchObject({ units: sumTo(MAX_ADDRESSES) - 2n - 3n })
  })

  it('never sends the address of a group allocated after the popover was opened, on any list', async () => {
    const h = harness()
    await h.balances.read(h.query())
    const made = allocateGroup(emptyTriageState(), { id: 'site-a', label: 'site-a', codes: ['ETH_0_1', 'BTC_0_1'] })
    if (!made.ok) throw new Error(made.reason)
    const asked = [...h.proven.map((call) => call.args[0] as string), ...h.routed.map((call) => call.args[0] as string)]
    for (const code of ['ETH_0_1', 'BTC_0_1'] as const) {
      const index = made.group.indexes[code] as number
      expect(asked).not.toContain(addressOf(code, index))
    }
    expect(h.derived.filter(([, index]) => index >= MAX_ADDRESSES)).toEqual([])
  })

  it('makes one Bitcoin burst when the Ethereum network is changed within the thirty seconds', async () => {
    const h = harness()
    await h.balances.read(h.query())
    await h.balances.read(h.query({ network: 'sepolia' }))
    expect(h.routed.filter((call) => call.fn === 'getUTXOs')).toHaveLength(MAX_ADDRESSES)
  })

  it('reads at most six at a time, so the router\'s limit of sixteen in flight is never reached', async () => {
    let running = 0
    let most = 0
    const h = harness({
      eth: [{ id: THIRD, name: 'My own node' }],
      route: async (_code, fn, args) => {
        if (fn !== 'getBalance') return []
        running += 1
        most = Math.max(most, running)
        await new Promise((resolve) => setTimeout(resolve, 2))
        running -= 1
        return hex(indexOfAddress(args[0] as string) + 1)
      }
    })
    await h.balances.read(h.query())
    expect(most).toBeGreaterThan(1)
    expect(most).toBeLessThanOrEqual(READ_WIDTH)
  })
})

describe('one burst for every caller', () => {
  it('joins a read already in flight for the account and network', async () => {
    const h = harness()
    const [one, two] = await Promise.all([h.balances.read(h.query()), h.balances.read(h.query())])
    expect(one).toBe(two)
    expect(h.proven).toHaveLength(MAX_ADDRESSES)
  })

  it('serves the cache for thirty seconds and reads again after', async () => {
    const h = harness()
    await h.balances.read(h.query())
    h.clock.now += CACHE_MS - 1
    await h.balances.read(h.query())
    expect(h.proven).toHaveLength(MAX_ADDRESSES)
    h.clock.now += 1
    await h.balances.read(h.query())
    expect(h.proven).toHaveLength(MAX_ADDRESSES * 2)
  })

  it('makes one burst of a popover read and a payment\'s within the thirty seconds, and a cold payment read shows under its own principal', async () => {
    const payment = harness()
    await payment.balances.read(payment.query({ principal: 'internal:payments', onBehalfOf: 'https://shop.example' }))
    expect(payment.tickets[0]?.info).toMatchObject({ caller: 'internal:payments', onBehalfOf: 'https://shop.example' })
    expect(payment.proven.every((call) => call.caller === 'internal:payments' && call.onBehalfOf === 'https://shop.example')).toBe(true)
    expect(payment.routed.filter((call) => call.fn === 'getUTXOs').every((call) => call.principal === 'internal:payments' && call.options.onBehalfOf === 'https://shop.example')).toBe(true)

    payment.clock.now += 5_000
    await payment.balances.read(payment.query())
    expect(payment.proven).toHaveLength(MAX_ADDRESSES)
    expect(payment.routed.filter((call) => call.fn === 'getUTXOs')).toHaveLength(MAX_ADDRESSES)
  })

  it('keeps a line for each account and network', async () => {
    const h = harness()
    await h.balances.read(h.query())
    await h.balances.read(h.query({ accountKey: 'builtin:orivon-mnemonic\nsecond' }))
    expect(h.proven).toHaveLength(MAX_ADDRESSES * 2)
    expect(h.balances.peek({ accountKey: 'someone else', network: 'mainnet' }).ethereum).toEqual({ state: 'pending' })
  })

  it('tells what is known without reading', async () => {
    const h = harness()
    expect(h.balances.peek({ accountKey: h.query().accountKey, network: 'mainnet' })).toMatchObject({ ethereum: { state: 'pending' }, bitcoin: { state: 'pending' }, prices: {} })
    await h.balances.read(h.query())
    expect(h.balances.peek({ accountKey: h.query().accountKey, network: 'mainnet' }).ethereum.state).toBe('ready')
    expect(h.proven).toHaveLength(MAX_ADDRESSES)
  })

  it('tells its listeners when an answer lands', async () => {
    const h = harness()
    const heard = vi.fn()
    h.balances.onChange(heard)
    await h.balances.read(h.query())
    expect(heard).toHaveBeenCalled()
  })
})

describe('test networks and prices', () => {
  it('asks only the built-in light client on a test network, by that network, and prices nothing', async () => {
    const h = harness({ eth: [{ id: THIRD, name: 'My own node' }, { id: LIGHT_CLIENT, name: 'Orivon light client' }] })
    const snapshot = await h.balances.read(h.query({ network: 'sepolia' }))
    expect(h.proven).toHaveLength(MAX_ADDRESSES)
    expect(h.proven.every((call) => call.network === 'sepolia')).toBe(true)
    expect(h.routed.filter((call) => call.code === 'ETH_NET_0_1_READONLY')).toEqual([])
    expect(h.routed.filter((call) => call.fn === 'price')).toEqual([])
    expect(snapshot.prices).toEqual({})
    expect(snapshot.ethereum).toMatchObject({ state: 'ready', badge: { kind: 'verified' } })
  })

  it('says none for a test network when the light client is not among the nodes', async () => {
    const h = harness({ eth: [{ id: THIRD, name: 'My own node' }] })
    expect((await h.balances.read(h.query({ network: 'hoodi' }))).ethereum).toEqual({ state: 'none' })
    expect(h.routed.filter((call) => call.code === 'ETH_NET_0_1_READONLY')).toEqual([])
  })

  it('prices a mainnet balance in dollars through the price codes, as the principal it reads as, once', async () => {
    const h = harness()
    const snapshot = await h.balances.read(h.query())
    expect(snapshot.prices).toEqual({ ethereum: '3000.50', bitcoin: '60000' })
    const asked = h.routed.filter((call) => call.fn === 'price')
    expect(asked.map((call) => [call.code, call.principal, call.args])).toEqual([['ETH_PRICE_0_1', 'internal:wallet', ['USD']], ['BTC_PRICE_0_1', 'internal:wallet', ['USD']]])
    h.clock.now += 1000
    await h.balances.read(h.query())
    expect(h.routed.filter((call) => call.fn === 'price')).toHaveLength(2)
  })

  it('leaves a balance unpriced when the price node cannot answer or answers something that is not a price', async () => {
    const down = harness({ price: async () => { throw new Error('down') } })
    expect((await down.balances.read(down.query())).prices).toEqual({})
    const odd = harness({ price: async (code) => code === 'ETH_PRICE_0_1' ? { price: '1e9999', at: 1, sources: 1 } : { price: 60000 } })
    expect((await odd.balances.read(odd.query())).prices).toEqual({})
  })
})
