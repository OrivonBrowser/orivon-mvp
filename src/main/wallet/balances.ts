// The balances of the person's main addresses, read from the nodes they have and labelled by the node that answered. One reader
// serves the toolbar popover and, later, a payment's holdings; it takes the internal principal it reads as, so the tracker names
// the caller, and it keeps one single-flight and one 30 s cache that nothing resets, so asking again never repeats a burst.
//
// Each chain walks the person's order of nodes itself, one provider at a time, and labels from the provider it asked: the router's
// own failover would let a node lower in the order answer under the label of the first. A balance is 'verified' only when the
// built-in light client says it checked every answer shown (`ProvenRead.proven`), never from a setting or a connection level.
import type { TriageState } from '../../wallet/address-groups.js'
import { MAIN_GROUP_ID, MAX_ADDRESSES, indexOf, ownIndexesOf } from '../../wallet/address-groups.js'
import { decodeBalancesOf, encodeBalancesOf, MULTICALL3 } from '../../wallet/eth/eth-token-calls.js'
import type { PinnedToken } from '../../wallet/eth/tokens.js'
import { MAINNET_CHAIN_ID, pinnedTokensOf, SEPOLIA_CHAIN_ID } from '../../wallet/eth/tokens.js'
import type { CallTicket, TrackedCallInfo } from '../standards/call-tracker.js'
import type { ProvenRead, ProvenReadOptions } from '../standards/builtin-providers/eth-net.js'
import type { StandardRouter } from '../standards/standard-router.js'

export type WalletNetwork = 'mainnet' | 'sepolia' | 'hoodi'
export type BalanceChain = 'ethereum' | 'bitcoin'
export type CryptoCode = 'ETH_0_1' | 'BTC_0_1'

/** A node that may answer a chain's reads. */
export interface NodeRef {
  readonly id: string
  /** Self-asserted for a node the person installed: shown stripped and bounded, never trusted. */
  readonly name: string
}

export type Badge =
  | { readonly kind: 'verified' }
  | { readonly kind: 'node', readonly name: string, readonly level: number | null }

export type ChainBalance =
  | { readonly state: 'ready', readonly units: bigint, readonly badge: Badge }
  /** A read is in flight, or has not started. */
  | { readonly state: 'pending' }
  /** No node of the person's could answer. */
  | { readonly state: 'none' }

export interface BalanceSnapshot {
  readonly ethereum: ChainBalance
  readonly bitcoin: ChainBalance
  /** US dollars for one coin, as decimal text. Only on mainnet, and only once a price node answered. */
  readonly prices: { readonly ethereum?: string, readonly bitcoin?: string }
}

export interface BalanceQuery {
  /** The internal principal the reads are made as: `internal:wallet` for the popover. */
  readonly principal: string
  /** Whom the reads serve, when a site caused them: the tracker names it, and the router meters the reads against it. */
  readonly onBehalfOf?: string
  /** The account and the provider that holds it, so two providers using one account id never share a cache line. */
  readonly accountKey: string
  readonly network: WalletNetwork
  /** Also read the pinned tokens' balances of the network, one batched call for each (a payment's holdings); the popover reads none. */
  readonly tokens?: boolean
  /** The chains to read; all of them when left out. A caller that takes a chain's amount from elsewhere leaves it out, so that chain's burst is never sent. */
  readonly chains?: readonly BalanceChain[]
  readonly triage: TriageState
  /** The address of the account's key at `index` on the default list of the code, or null when it cannot be spelled. */
  readonly derive: (code: CryptoCode, index: number) => Promise<string | null>
}

export interface BalanceDeps {
  /** The nodes of a network code that answer its reads, in the person's order. */
  readonly nodesFor: (code: 'ETH_NET_0_1' | 'BTC_NET_0_1') => readonly NodeRef[]
  /** The id of the built-in light client's provider. */
  readonly lightClientId: string
  readonly callInternal: StandardRouter['callInternal']
  readonly provenRead: (fn: string, args: readonly unknown[], options: ProvenReadOptions) => Promise<ProvenRead>
  /** The level Orivon or a score provider gave a node, or null when nobody rated it. */
  readonly levelOf: (providerId: string) => number | null
  /** Opens an entry for the built-in read on the tracker, which the router does for every call it routes. */
  readonly track: (info: TrackedCallInfo) => CallTicket
  readonly waitWords: (code: string) => string
  readonly now: () => number
}

export interface WalletBalances {
  /** What is known now, without reading: fresh answers, and `pending` where a read would be needed. */
  peek: (query: Pick<BalanceQuery, 'accountKey' | 'network'>) => BalanceSnapshot
  /** What is known now of each pinned token of the query's network, by symbol: `pending` where `read` with `tokens` would be needed. */
  peekTokens: (query: Pick<BalanceQuery, 'accountKey' | 'network'>) => Readonly<Record<string, ChainBalance>>
  /** Reads what the cache lacks, joining a read already in flight for the account and network. */
  read: (query: BalanceQuery) => Promise<BalanceSnapshot>
  /** Calls `listener` each time a chain's answer or a price lands. */
  onChange: (listener: () => void) => () => void
}

export const CACHE_MS = 30_000
/** A node that could not answer is not asked again for this long, so a reopened popover does not repeat a burst at a node that is down. */
export const FAILED_MS = 10_000
/** Reads in flight at once per chain: the router lets 16 of a code run, and the rest would be refused 'limit'. */
export const READ_WIDTH = 6
const READ_MS = 15_000
const FLIGHT_MS = 60_000
const MAX_LINES = 256

interface Chain {
  readonly name: BalanceChain
  readonly crypto: CryptoCode
  readonly nodeCode: 'ETH_NET_0_1' | 'BTC_NET_0_1'
  readonly readCode: 'ETH_NET_0_1_READONLY' | 'BTC_NET_0_1_READONLY'
  readonly priceCode: 'ETH_PRICE_0_1' | 'BTC_PRICE_0_1'
}

const CHAINS: readonly Chain[] = [
  { name: 'ethereum', crypto: 'ETH_0_1', nodeCode: 'ETH_NET_0_1', readCode: 'ETH_NET_0_1_READONLY', priceCode: 'ETH_PRICE_0_1' },
  { name: 'bitcoin', crypto: 'BTC_0_1', nodeCode: 'BTC_NET_0_1', readCode: 'BTC_NET_0_1_READONLY', priceCode: 'BTC_PRICE_0_1' }
]

/** The chain whose pinned tokens a wallet network reads; a network with none reads no token. */
const CHAIN_OF_NETWORK: Readonly<Record<WalletNetwork, number | undefined>> = { mainnet: MAINNET_CHAIN_ID, sepolia: SEPOLIA_CHAIN_ID, hoodi: undefined }

const PRICE = /^\d{1,12}(?:\.\d{1,18})?$/

interface Line {
  readonly at: number
  readonly balance?: Extract<ChainBalance, { state: 'ready' }>
}

/**
 * The indexes the wallet reads for a code: the first `MAX_ADDRESSES`, then every index taken for the person's own receiving
 * (`takeUnusedIndex`), wherever it lies, less every index a group other than the main one holds. An index belongs to one group on every
 * list and account, so leaving it out leaves out the address of any list there. A site's separate address is never among them.
 */
export function mainIndexes (triage: TriageState, code: string): number[] {
  const separate = new Set(triage.groups.filter((group) => group.id !== MAIN_GROUP_ID).flatMap((group) => indexOf(group, code) ?? []))
  const range = Array.from({ length: MAX_ADDRESSES }, (_, index) => index)
  return [...new Set([...range, ...ownIndexesOf(triage, code)])].filter((index) => !separate.has(index))
}

/** Runs `work` over `items`, at most `width` at a time, stopping at the first failure. */
async function inPool<T, R> (items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
  const out = new Array<R>(items.length)
  let next = 0
  let failed = false
  const lane = async (): Promise<void> => {
    while (!failed && next < items.length) {
      const at = next++
      try {
        out[at] = await work(items[at] as T)
      } catch (error) {
        failed = true
        throw error
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(width, items.length) }, lane))
  return out
}

const hexUnits = (value: unknown): bigint => {
  if (typeof value !== 'string' || !/^0x[0-9a-f]{1,64}$/i.test(value)) throw new Error('not a quantity')
  return BigInt(value)
}

function satsOf (value: unknown): bigint {
  if (!Array.isArray(value)) throw new Error('not a list of coins')
  let total = 0n
  for (const coin of value as unknown[]) {
    const sats = (coin as { sats?: unknown } | null)?.sats
    if (typeof sats !== 'number' || !Number.isSafeInteger(sats) || sats < 0) throw new Error('not an amount')
    total += BigInt(sats)
  }
  return total
}

export function createWalletBalances (deps: BalanceDeps): WalletBalances {
  const lines = new Map<string, Line>()
  const prices = new Map<string, { readonly at: number, readonly price?: string }>()
  const flights = new Map<string, Promise<BalanceSnapshot>>()
  /** The main addresses an account spelled, kept for the cache time so a payment read after the popover's does not ask the account again. */
  const derived = new Map<string, { readonly at: number, readonly list: string[] }>()
  const priceFlights = new Map<string, Promise<void>>()
  const listeners = new Set<() => void>()

  const changed = (): void => {
    for (const listener of [...listeners]) {
      try { listener() } catch (error) { console.warn(`[wallet] a balance listener failed: ${String(error)}`) }
    }
  }
  // Bitcoin reads do not depend on the Ethereum network, so one choice of network never repeats a Bitcoin burst.
  const lineKey = (query: Pick<BalanceQuery, 'accountKey' | 'network'>, chain: Chain, providerId: string): string => `${query.accountKey}\n${chain.name === 'bitcoin' ? 'mainnet' : query.network}\n${chain.name}\n${providerId}`
  const fresh = (line: Line | undefined): line is Line => line !== undefined && deps.now() - line.at < (line.balance === undefined ? FAILED_MS : CACHE_MS)

  function sweep (): void {
    if (lines.size <= MAX_LINES) return
    for (const [key, line] of lines) if (!fresh(line)) lines.delete(key)
  }

  /** The nodes a chain on `network` may ask: the person's order on mainnet, the built-in light client alone on a test network, which no module code can name. */
  function nodes (chain: Chain, network: WalletNetwork): readonly NodeRef[] {
    const all = deps.nodesFor(chain.nodeCode)
    return chain.name === 'ethereum' && network !== 'mainnet' ? all.filter((node) => node.id === deps.lightClientId) : all
  }

  function peekNodes (list: readonly NodeRef[], keyOf: (providerId: string) => string): ChainBalance {
    for (const node of list) {
      const line = lines.get(keyOf(node.id))
      if (!fresh(line)) return { state: 'pending' }
      if (line.balance !== undefined) return line.balance
    }
    return { state: 'none' }
  }

  const peekChain = (query: Pick<BalanceQuery, 'accountKey' | 'network'>, chain: Chain): ChainBalance => peekNodes(nodes(chain, query.network), (providerId) => lineKey(query, chain, providerId))

  const tokenKey = (query: Pick<BalanceQuery, 'accountKey' | 'network'>, token: PinnedToken, providerId: string): string => `${query.accountKey}\n${query.network}\ntoken:${token.symbol}\n${providerId}`

  function tokensOf (network: WalletNetwork): readonly PinnedToken[] {
    const chainId = CHAIN_OF_NETWORK[network]
    return chainId === undefined ? [] : pinnedTokensOf(chainId)
  }

  function pricesFor (network: WalletNetwork): BalanceSnapshot['prices'] {
    if (network !== 'mainnet') return {}
    const answer = (chain: Chain): string | undefined => {
      const held = prices.get(chain.priceCode)
      return held?.price !== undefined && deps.now() - held.at < CACHE_MS ? held.price : undefined
    }
    const ethereum = answer(CHAINS[0] as Chain)
    const bitcoin = answer(CHAINS[1] as Chain)
    return { ...(ethereum === undefined ? {} : { ethereum }), ...(bitcoin === undefined ? {} : { bitcoin }) }
  }

  const peekTokens: WalletBalances['peekTokens'] = (query) => Object.fromEntries(tokensOf(query.network).map((token) => [token.symbol, peekNodes(nodes(CHAINS[0] as Chain, query.network), (providerId) => tokenKey(query, token, providerId))]))

  const peek: WalletBalances['peek'] = (query) => ({ ethereum: peekChain(query, CHAINS[0] as Chain), bitcoin: peekChain(query, CHAINS[1] as Chain), prices: pricesFor(query.network) })

  /** One node's answer for every address, or null when it could not give one. */
  async function askNode (query: BalanceQuery, chain: Chain, node: NodeRef, addresses: readonly string[], signal: AbortSignal): Promise<Extract<ChainBalance, { state: 'ready' }> | null> {
    const viaClient = chain.name === 'ethereum' && node.id === deps.lightClientId
    const ticket = viaClient ? deps.track({ caller: query.principal, ...(query.onBehalfOf === undefined ? {} : { onBehalfOf: query.onBehalfOf }), code: chain.readCode, waitWords: deps.waitWords(chain.readCode) }) : undefined
    let proven = viaClient
    const one = async (address: string): Promise<bigint> => {
      if (viaClient) {
        const answer = await deps.provenRead('getBalance', [address, 'latest'], { caller: query.principal, ...(query.onBehalfOf === undefined ? {} : { onBehalfOf: query.onBehalfOf }), signal, deadlineMs: READ_MS, ...(query.network === 'mainnet' ? {} : { network: query.network }) })
        proven &&= answer.proven
        return hexUnits(answer.value)
      }
      const options = { provider: node.id, signal, ...(query.onBehalfOf === undefined ? {} : { onBehalfOf: query.onBehalfOf }) }
      if (chain.name === 'ethereum') return hexUnits(await deps.callInternal(query.principal, chain.readCode, 'getBalance', [address, 'latest'], options))
      return satsOf(await deps.callInternal(query.principal, chain.readCode, 'getUTXOs', [address], options))
    }
    try {
      // The first address alone: a node that cannot answer is found out by one read, not by a burst.
      const first = await one(addresses[0] as string)
      const rest = await inPool(addresses.slice(1), READ_WIDTH, one)
      const units = [first, ...rest].reduce((sum, part) => sum + part, 0n)
      const badge: Badge = viaClient && proven ? { kind: 'verified' } : { kind: 'node', name: node.name, level: deps.levelOf(node.id) }
      return { state: 'ready', units, badge }
    } catch {
      return null
    } finally {
      ticket?.end()
    }
  }

  /** One node's answer for a token across every address, in a single batched call, or null when it could not give one. */
  async function askTokenNode (query: BalanceQuery, token: PinnedToken, node: NodeRef, addresses: readonly string[], signal: AbortSignal): Promise<Extract<ChainBalance, { state: 'ready' }> | null> {
    const data = encodeBalancesOf(token.contract, addresses)
    if (data === null) return null
    const chain = CHAINS[0] as Chain
    const viaClient = node.id === deps.lightClientId
    const onBehalf = query.onBehalfOf === undefined ? {} : { onBehalfOf: query.onBehalfOf }
    const ticket = viaClient ? deps.track({ caller: query.principal, ...onBehalf, code: chain.readCode, waitWords: deps.waitWords(chain.readCode) }) : undefined
    const call = [{ to: MULTICALL3, data }, 'latest', { ccipRead: false }]
    try {
      let reply: unknown
      let proven = false
      if (viaClient) {
        const answer = await deps.provenRead('call', call, { caller: query.principal, ...onBehalf, signal, deadlineMs: READ_MS, ...(query.network === 'mainnet' ? {} : { network: query.network }) })
        reply = answer.value
        proven = answer.proven
      } else {
        reply = await deps.callInternal(query.principal, chain.readCode, 'call', call, { provider: node.id, signal, ...onBehalf })
      }
      const answered = (reply as { data?: unknown } | null)?.data
      const balances = answered instanceof Uint8Array ? decodeBalancesOf(answered, addresses.length) : null
      if (balances === null) return null
      const badge: Badge = viaClient && proven ? { kind: 'verified' } : { kind: 'node', name: node.name, level: deps.levelOf(node.id) }
      return { state: 'ready', units: balances.reduce((sum, part) => sum + part, 0n), badge }
    } catch {
      return null
    } finally {
      ticket?.end()
    }
  }

  /** The pinned tokens of the query's network, one batched call each to the first node that answers; a token already fresh in the cache is not asked again. */
  async function readTokens (query: BalanceQuery, addressesOf: () => Promise<string[]>, signal: AbortSignal): Promise<void> {
    const wanted = tokensOf(query.network)
    if (wanted.length === 0) return
    const list = await addressesOf().catch(() => [])
    if (list.length === 0) return
    for (const token of wanted) {
      for (const node of nodes(CHAINS[0] as Chain, query.network)) {
        const key = tokenKey(query, token, node.id)
        const held = lines.get(key)
        if (fresh(held)) {
          if (held.balance !== undefined) break
          continue
        }
        const balance = await askTokenNode(query, token, node, list, signal)
        lines.set(key, balance === null ? { at: deps.now() } : { at: deps.now(), balance })
        sweep()
        changed()
        if (balance !== null) break
      }
    }
  }

  async function readChain (query: BalanceQuery, chain: Chain, signal: AbortSignal, addressesOf: () => Promise<string[]>): Promise<void> {
    let addresses: Promise<string[]> | undefined
    const derived = addressesOf
    for (const node of nodes(chain, query.network)) {
      const key = lineKey(query, chain, node.id)
      const held = lines.get(key)
      if (fresh(held)) {
        if (held.balance !== undefined) return
        continue
      }
      addresses ??= derived()
      const list = await addresses.catch(() => [])
      // An account that spells no address (locked, say) leaves nothing to ask: every node counts as unable, and nothing is sent.
      const balance = list.length === 0 ? null : await askNode(query, chain, node, list, signal)
      lines.set(key, balance === null ? { at: deps.now() } : { at: deps.now(), balance })
      sweep()
      changed()
      if (balance !== null) return
    }
  }

  /** A price is fetched once the balance it prices is known; one that fails leaves the amount without a dollar line. */
  async function readPrice (query: BalanceQuery, chain: Chain): Promise<void> {
    const held = prices.get(chain.priceCode)
    if (held !== undefined && deps.now() - held.at < (held.price === undefined ? FAILED_MS : CACHE_MS)) return
    const running = priceFlights.get(chain.priceCode)
    if (running !== undefined) return await running
    const flight = (async (): Promise<void> => {
      let price: string | undefined
      try {
        const answer = await deps.callInternal(query.principal, chain.priceCode, 'price', ['USD'], query.onBehalfOf === undefined ? {} : { onBehalfOf: query.onBehalfOf })
        const text = (answer as { price?: unknown } | null)?.price
        if (typeof text === 'string' && PRICE.test(text)) price = text
      } catch {
        // Without a price the amount is shown without a dollar line.
      }
      prices.set(chain.priceCode, { at: deps.now(), ...(price === undefined ? {} : { price }) })
      changed()
    })().finally(() => { priceFlights.delete(chain.priceCode) })
    priceFlights.set(chain.priceCode, flight)
    await flight
  }

  async function run (query: BalanceQuery): Promise<BalanceSnapshot> {
    const controller = new AbortController()
    const backstop = setTimeout(() => { controller.abort() }, FLIGHT_MS)
    backstop.unref?.()
    try {
      const derivations = new Map<Chain, Promise<string[]>>()
      const addressesOf = (chain: Chain) => (): Promise<string[]> => {
        const held = derivations.get(chain)
        if (held !== undefined) return held
        const indexes = mainIndexes(query.triage, chain.crypto)
        const key = `${query.accountKey}\n${chain.crypto}\n${indexes.join(',')}`
        const kept = derived.get(key)
        const made = kept !== undefined && deps.now() - kept.at < CACHE_MS
          ? Promise.resolve(kept.list)
          : inPool(indexes, READ_WIDTH, async (index) => await query.derive(chain.crypto, index)).then((found) => {
            const list = found.filter((address): address is string => address !== null)
            // A list is kept only when the account spelled addresses: a locked account is asked again at the next read.
            if (list.length > 0) {
              if (derived.size >= MAX_LINES) derived.delete(derived.keys().next().value as string)
              derived.set(key, { at: deps.now(), list })
            }
            return list
          })
        derivations.set(chain, made)
        return made
      }
      await Promise.all(CHAINS.filter((chain) => query.chains?.includes(chain.name) ?? true).map(async (chain) => {
        await readChain(query, chain, controller.signal, addressesOf(chain))
        if (query.network === 'mainnet' && peekChain(query, chain).state === 'ready') await readPrice(query, chain)
      }))
      if (query.tokens === true) await readTokens(query, addressesOf(CHAINS[0] as Chain), controller.signal)
    } finally {
      clearTimeout(backstop)
    }
    return peek(query)
  }

  return {
    peek,
    peekTokens,
    read (query) {
      // A read of the tokens too is a flight of its own, and so is a read of some chains only: a read joins a flight that covers it, and otherwise
      // waits for the others of the account and network, so the addresses are never asked twice.
      const all = `${query.accountKey}\n${query.network}`
      const own = query.chains === undefined ? all : `${all}\nchains:${[...query.chains].sort().join(',')}`
      const key = query.tokens === true ? `${own}\ntokens` : own
      for (const base of own === all ? [all] : [own, all]) {
        const running = flights.get(`${base}\ntokens`) ?? (query.tokens === true ? undefined : flights.get(base))
        if (running !== undefined) return running
      }
      const earlier = [...flights].filter(([other]) => other === all || other.startsWith(`${all}\n`)).map(([, other]) => other)
      const flight = (async () => {
        await Promise.allSettled(earlier)
        return await run(query)
      })().finally(() => { flights.delete(key) })
      flights.set(key, flight)
      return flight
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
