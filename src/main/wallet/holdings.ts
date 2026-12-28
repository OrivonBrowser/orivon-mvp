// What the addresses of the person's own hold of one asset, asked of the Crypto of the coin (`money.holdings`) one asset a call, so that each amount has a label of
// its own, and labelled by the nodes the router saw answer. One reader serves the process: its single flight and its 30 s cache are shared, and nothing resets them,
// so asking again never repeats a burst. An amount that could not be read is `none`, never a smaller one. A balance is `verified` only when the Crypto says it proved
// it and every read the router saw asked with proof was proven, never from a setting or a connection level.
import type { StandardCode } from '../../contracts/index.js'
import type { TriageState } from '../../wallet/address-groups.js'
import { MAX_ADDRESSES, ownIndexesOf, separateIndexesOf } from '../../wallet/address-groups.js'
import type { CryptoMoney, Holding, MoneySource, NodeRead } from './crypto-money.js'

/** Where one of the person's own addresses lies, as a Crypto is told it. */
export type HoldingSource = Pick<MoneySource, 'path' | 'address' | 'format'>

export type Badge =
  | { readonly kind: 'verified' }
  | { readonly kind: 'node', readonly name: string, readonly level: number | null }

export type ChainBalance =
  | { readonly state: 'ready', readonly units: bigint, readonly badge: Badge }
  /** A read is in flight, or has not started. */
  | { readonly state: 'pending' }
  /** No node of the person's could answer. */
  | { readonly state: 'none' }

export interface HeldAsset {
  readonly balance: ChainBalance
  /** US dollars for one coin, as decimal text, when the Crypto gave one with the amount. */
  readonly usd?: string
}

export interface HoldingsQuery {
  /** The account and the provider that holds it, so two providers using one account id never share a cache line. */
  readonly accountKey: string
  readonly code: StandardCode
  /** The asset as the Crypto lists it. */
  readonly asset: string
  /** The indexes of the person's own addresses of the code (`mainIndexes`). */
  readonly indexes: readonly number[]
  /** The address of the account's key at `index`, or null when it cannot be spelled. */
  readonly derive: (index: number) => Promise<HoldingSource | null>
}

export interface HoldingsDeps {
  /** The money of the active Crypto of the code, asked on the wallet's own behalf, or undefined when none is active. */
  readonly money: (code: StandardCode) => Pick<CryptoMoney, 'by' | 'holdings'> | undefined
  /** How the person knows the node `providerId` of the chain code `code`. */
  readonly nodeName: (code: string, providerId: string) => string | undefined
  /** The level Orivon or a score provider gave a node, or null when nobody rated it. */
  readonly levelOf: (providerId: string) => number | null
  readonly now: () => number
}

export interface WalletHoldings {
  /** What is known now, without reading: a fresh answer, or `pending` where a read would be needed. */
  peek: (query: Pick<HoldingsQuery, 'accountKey' | 'code' | 'asset'>) => HeldAsset
  /** Reads the asset when the cache lacks it, joining a read of it already in flight. */
  read: (query: HoldingsQuery) => Promise<void>
  /** Calls `listener` each time an answer lands. */
  onChange: (listener: () => void) => () => void
}

export const CACHE_MS = 30_000
/** An asset that could not be read is not asked again for this long, so a reopened popover does not repeat a burst at a node that is down. */
export const FAILED_MS = 10_000
/** Keys asked of the Account at once. */
export const DERIVE_WIDTH = 6
const MAX_LINES = 256

/**
 * The indexes the wallet reads for a code: the first `MAX_ADDRESSES`, then every index taken for the person's own receiving
 * (`takeUnusedIndex`), wherever it lies, less every index a group other than the main one holds. An index belongs to one group on every
 * list and account, so leaving it out leaves out the address of any list there. A site's separate address is never among them.
 */
export function mainIndexes (triage: TriageState, code: string): number[] {
  const separate = separateIndexesOf(triage, code)
  const range = Array.from({ length: MAX_ADDRESSES }, (_, index) => index)
  return [...new Set([...range, ...ownIndexesOf(triage, code)])].filter((index) => !separate.has(index))
}

/** Runs `work` over `items`, at most `width` at a time, stopping at the first failure. */
export async function inPool<T, R> (items: readonly T[], width: number, work: (item: T) => Promise<R>): Promise<R[]> {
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

interface Line extends HeldAsset {
  readonly at: number
}

export function createWalletHoldings (deps: HoldingsDeps): WalletHoldings {
  const lines = new Map<string, Line>()
  const flights = new Map<string, Promise<void>>()
  /** The main addresses an account spelled, kept for the cache time so a second asset of a coin does not ask the account again. */
  const derived = new Map<string, { readonly at: number, readonly list: Promise<HoldingSource[]> }>()
  const listeners = new Set<() => void>()

  const changed = (): void => {
    for (const listener of [...listeners]) {
      try { listener() } catch (error) { console.warn(`[wallet] a balance listener failed: ${String(error)}`) }
    }
  }
  const keyOf = (query: Pick<HoldingsQuery, 'accountKey' | 'code' | 'asset'>): string => `${query.accountKey}\n${query.code}\n${query.asset}`
  const fresh = (line: Line | undefined): line is Line => line !== undefined && deps.now() - line.at < (line.balance.state === 'ready' ? CACHE_MS : FAILED_MS)

  function sourcesOf (query: HoldingsQuery): Promise<HoldingSource[]> {
    const key = `${query.accountKey}\n${query.code}\n${query.indexes.join(',')}`
    const kept = derived.get(key)
    if (kept !== undefined && deps.now() - kept.at < CACHE_MS) return kept.list
    const list = inPool(query.indexes, DERIVE_WIDTH, query.derive).then((found) => found.filter((source): source is HoldingSource => source !== null))
    if (derived.size >= MAX_LINES) derived.delete(derived.keys().next().value as string)
    derived.set(key, { at: deps.now(), list })
    // A list is kept only when the account spelled addresses: a locked account is asked again at the next read.
    void list.then((found) => { if (found.length === 0 && derived.get(key)?.list === list) derived.delete(key) }, () => { derived.delete(key) })
    return list
  }

  /** The nodes that fed the amount, or the Crypto itself when the router saw none; with several, the lowest rated one, so a sum is never labelled above its weakest part. */
  function badgeOf (code: string, crypto: string, holding: Holding, reads: readonly NodeRead[]): Badge {
    if (holding.proven) return { kind: 'verified' }
    const answered = [...new Map(reads.map((read) => [read.provider, read])).values()]
    const rank = (read: NodeRead): number => deps.levelOf(read.provider) ?? 0
    const weakest = answered.sort((a, b) => rank(a) - rank(b))[0]
    return weakest === undefined
      ? { kind: 'node', name: crypto, level: null }
      : { kind: 'node', name: deps.nodeName(weakest.code, weakest.provider) ?? crypto, level: deps.levelOf(weakest.provider) }
  }

  async function ask (query: HoldingsQuery): Promise<HeldAsset> {
    const none: HeldAsset = { balance: { state: 'none' } }
    const money = deps.money(query.code)
    if (money === undefined) return none
    // An account that spells no address (locked, say) leaves nothing to ask.
    const sources = await sourcesOf(query).catch(() => [])
    if (sources.length === 0) return none
    const answer = await money.holdings(sources, [query.asset])
    const holding = answer.ok ? answer.value.holdings.find((each) => each.asset === query.asset) : undefined
    if (!answer.ok || holding === undefined) {
      // In constant words and the code alone: the report tells a balance not read from none held, and names no address.
      console.warn(`[wallet] no balance of ${query.code} was read`)
      return none
    }
    return { balance: { state: 'ready', units: holding.units, badge: badgeOf(query.code, money.by.name, holding, answer.value.reads) }, ...(holding.usd === undefined ? {} : { usd: holding.usd }) }
  }

  return {
    peek (query) {
      const line = lines.get(keyOf(query))
      if (!fresh(line)) return { balance: { state: 'pending' } }
      const { at, ...held } = line
      return held
    },
    read (query) {
      const key = keyOf(query)
      if (fresh(lines.get(key))) return Promise.resolve()
      const running = flights.get(key)
      if (running !== undefined) return running
      const flight = ask(query).catch((error: unknown): HeldAsset => {
        console.warn(`[wallet] a balance of ${query.code} could not be read: ${String(error)}`)
        return { balance: { state: 'none' } }
      }).then((held) => {
        lines.set(key, { ...held, at: deps.now() })
        if (lines.size > MAX_LINES) for (const [other, line] of lines) if (!fresh(line)) lines.delete(other)
        changed()
      }).finally(() => { flights.delete(key) })
      flights.set(key, flight)
      return flight
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
