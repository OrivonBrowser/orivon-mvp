// What the person does about storage on Swarm: see the node's wallet and what it holds, ask what a size and a duration cost, buy it after a
// confirmation the browser draws, and watch the batch become usable. The only code that opens the broadcast gate (node-broadcast-gate.ts), and
// it opens it for the one purchase the person confirmed, from the moment the node is asked to buy until the node has answered. Everything the
// page learns is words: no key, no transaction, and an address only as the wallet to send to.
import {
  DURATIONS, MIN_DEPTH, PROPAGATION_SECONDS, SIZES, batchStateOf, bzzWords, daysLeftWords, effectiveBytes, fillOf, parseQuote, parseStamps,
  planWords, shortfallWords, sizeWords, stateWords, xdaiWords
} from '../../protocols/swarm-node/storage-plan.js'
import type { BatchState, Quote, Stamp } from '../../protocols/swarm-node/storage-plan.js'
import type { LocalNodeState } from '../../protocols/local-node/protocol.js'
import { planCost } from '../../protocols/swarm-node/postage.js'
import { nodeUnreadyWords } from '../../protocols/swarm-node/protocol.js'
import type { NodeBroadcastGate } from './node-broadcast-gate.js'
import { readBalances } from './swarm-storage-chain.js'
import type { Ask, LoopbackFetch } from './swarm-storage-chain.js'

/** How a purchase ended, in fixed words: a report counts these and nothing else about a purchase. */
export const PURCHASE_OUTCOMES = ['bought', 'declined', 'not-funded', 'not-ready', 'busy', 'node-refused', 'failed', 'quote-refused'] as const
export type PurchaseOutcome = typeof PURCHASE_OUTCOMES[number]

/** The node's own bound on a buy is five minutes; a quote or a list of batches takes it far less. */
const BUY_TIMEOUT_MS = 5 * 60_000 + 10_000
const QUOTE_TIMEOUT_MS = 45_000
const READ_TIMEOUT_MS = 10_000
const BALANCE_TIMEOUT_MS = 25_000
const WATCH_EVERY_MS = 5_000
/** The wait for a batch is followed for as long as the network may take to know it, then twice that. */
const WATCH_FOR_MS = PROPAGATION_SECONDS * 2 * 1000
const LISTED_BATCHES = 6
const PRICE_DOES_NOT_ADD_UP = 'The node answered with a price that does not add up, so nothing was bought. Try again in a moment.'
const REASON_CHARS = 140

export interface StorageNode {
  readonly ensure: () => Promise<LocalNodeState>
  readonly state: () => LocalNodeState
  readonly endpoint: () => string
}

/** What the confirmation says, already in words. */
export interface PurchaseFacts {
  readonly size: string
  readonly days: number
  readonly cost: string
  readonly fees: string
  readonly wallet: string
}
export type Confirm = (facts: PurchaseFacts) => Promise<boolean>

export interface StorageDeps {
  readonly node: StorageNode
  /** Asks the node's API (a loopback address); the caller bounds each request with a signal. */
  readonly fetch: LoopbackFetch
  /** The node's wallet, from its keystore; undefined until the node has started once. */
  readonly address: () => string | undefined
  /** The browser's Gnosis Chain light client as JSON-RPC text in and out; undefined when nothing answers for the chain. */
  readonly chain?: Ask
  readonly gate: Pick<NodeBroadcastGate, 'open' | 'close'>
  /** The view changed: a page showing it reads it again. */
  readonly changed: () => void
  /** The uploads the browser is making or has just made; none when nothing publishes. */
  readonly uploads?: () => readonly UploadView[]
  readonly now?: () => number
  /** Runs `run` after `ms`; returns the way to cancel it. */
  readonly later?: (run: () => void, ms: number) => () => void
}

/** `waiting` is the minute after a purchase in which the network learns of the batch; it follows the others and does not stop them. */
export type Phase = 'idle' | 'quoting' | 'confirming' | 'buying' | 'waiting'

export interface BatchView {
  readonly state: BatchState
  readonly words: string
  readonly holds: string
  readonly used: string
  readonly left: string
}

/** An upload to Swarm as Settings shows it: words and sizes, never a content id, a reference or a batch. */
export interface UploadView {
  readonly phase: 'sending' | 'paused' | 'done' | 'failed'
  readonly words: string
  /** The site the folder belongs to, when it has one. */
  readonly site: string | undefined
  readonly bytes: number
  readonly files: number
}

export interface QuoteView {
  readonly size: string
  readonly days: number
  readonly words: string
  /** What the wallet lacks before this can be bought, in words; absent when nothing. */
  readonly shortfall?: string
  /** Whether Buy is offered. */
  readonly buyable: boolean
}

export interface StorageView {
  readonly node: LocalNodeState['state']
  readonly nodeWhy?: string
  readonly address?: string
  readonly wallet: { readonly state: 'unknown' | 'reading' | 'read' | 'unreadable', readonly xdai?: string, readonly xbzz?: string }
  readonly quote?: QuoteView
  readonly phase: Phase
  readonly problem?: string
  /** When the batch is expected to be usable, in ms since the epoch: the page counts down to it. */
  readonly waitEndsAt?: number
  readonly batches: readonly BatchView[]
  /** The uploads under way and those that just ended, newest first. */
  readonly uploads: readonly UploadView[]
}

export interface StorageReading {
  readonly purchases: Readonly<Record<PurchaseOutcome, number>>
  readonly batch: BatchState
}

export interface SwarmStorage {
  readonly view: () => StorageView
  /** Starts the node when nothing has, so it makes its wallet. */
  readonly start: () => Promise<StorageView>
  /** Reads the balances and the batches again. */
  readonly read: () => Promise<StorageView>
  readonly quote: (size: string, days: number) => Promise<StorageView>
  readonly buy: (size: string, days: number, confirm: Confirm) => Promise<StorageView>
  readonly reading: () => StorageReading
}

const RANK: Readonly<Record<BatchState, number>> = { usable: 0, 'nearly-full': 1, 'nearly-expired': 2, waiting: 3, full: 4, rejected: 5, expired: 6, none: 7 }

/** The batch that stands for the rest in a report: the best one there is. */
export function leadState (stamps: readonly Stamp[]): BatchState {
  let lead: BatchState = 'none'
  for (const stamp of stamps) {
    const state = batchStateOf(stamp)
    if (RANK[state] < RANK[lead]) lead = state
  }
  return lead
}

function batchView (stamp: Stamp): BatchView {
  const state = batchStateOf(stamp)
  const fill = Math.round(fillOf(stamp) * 100)
  return { state, words: stateWords(state), holds: `Holds about ${sizeWords(effectiveBytes(stamp.depth))}`, used: `${String(fill)}% of its fullest part used`, left: daysLeftWords(stamp.ttlSeconds) }
}

const whyOf = (node: LocalNodeState): string | undefined => node.state === 'failed' || node.state === 'off' ? node.reason : undefined

const short = (text: string): string => text.replace(/\s+/g, ' ').trim().slice(0, REASON_CHARS)

async function reasonOf (response: Response): Promise<string> {
  try {
    const body: unknown = await response.json()
    const said = typeof body === 'object' && body !== null ? (body as { error?: unknown, message?: unknown }) : {}
    const text = typeof said.error === 'string' ? said.error : typeof said.message === 'string' ? said.message : ''
    return short(text)
  } catch {
    return ''
  }
}

const batchIdOf = (body: unknown): string | undefined => {
  const id = typeof body === 'object' && body !== null ? (body as { batchId?: unknown }).batchId : undefined
  return typeof id === 'string' && /^[0-9a-f]{64}$/.test(id) ? id : undefined
}

export function createSwarmStorage (deps: StorageDeps): SwarmStorage {
  const now = deps.now ?? Date.now
  const later = deps.later ?? ((run, ms) => { const timer = setTimeout(run, ms); timer.unref(); return () => { clearTimeout(timer) } })
  const outcomes = Object.fromEntries(PURCHASE_OUTCOMES.map((outcome) => [outcome, 0])) as Record<PurchaseOutcome, number>
  let wallet: StorageView['wallet'] = { state: 'unknown' }
  let stamps: readonly Stamp[] = []
  let quoted: { readonly size: string, readonly days: number, readonly quote: Quote } | undefined
  let phase: Phase = 'idle'
  let problem: string | undefined
  let boughtAt: number | undefined
  let watching: (() => void) | undefined
  let working = false

  const end = (outcome: PurchaseOutcome, words?: string): void => {
    outcomes[outcome] += 1
    problem = words
  }

  function view (): StorageView {
    const node = deps.node.state()
    const address = deps.address()
    const why = whyOf(node)
    const quote = quoted === undefined ? undefined : quoteView(quoted.size, quoted.days, quoted.quote)
    return {
      node: node.state,
      ...(why === undefined ? {} : { nodeWhy: why }),
      ...(address === undefined ? {} : { address }),
      wallet,
      ...(quote === undefined ? {} : { quote }),
      phase: phase === 'idle' && boughtAt !== undefined ? 'waiting' : phase,
      ...(problem === undefined ? {} : { problem }),
      ...(boughtAt === undefined ? {} : { waitEndsAt: boughtAt + PROPAGATION_SECONDS * 1000 }),
      batches: stamps.slice(0, LISTED_BATCHES).map(batchView),
      uploads: deps.uploads?.() ?? []
    }
  }

  function quoteView (size: string, days: number, quote: Quote): QuoteView {
    const shortfall = shortfallWords(quote)
    const buyable = shortfall === undefined && quote.sufficientFunds && quote.bzzToAcquirePlur === 0n && quote.settlementDepositPlur === 0n
    return { size, days, words: planWords(quote), ...(shortfall === undefined ? {} : { shortfall }), buyable }
  }

  const changed = (): void => { deps.changed() }

  async function readBatches (): Promise<void> {
    try {
      const response = await deps.fetch(`${deps.node.endpoint()}/stamps`, { signal: AbortSignal.timeout(READ_TIMEOUT_MS) })
      if (response.ok) stamps = parseStamps(await response.json())
    } catch {
      // The node is not answering: the list stays as it was, and the node's own state says why.
    }
  }

  async function readWallet (address: string): Promise<void> {
    if (deps.chain === undefined) { wallet = { state: 'unreadable' }; return }
    wallet = { ...wallet, state: 'reading' }
    changed()
    let cancel = (): void => {}
    try {
      const timeout = new Promise<never>((_resolve, reject) => { cancel = later(() => { reject(new Error('the chain took too long')) }, BALANCE_TIMEOUT_MS) })
      const balances = await Promise.race([readBalances(deps.chain, address), timeout])
      wallet = { state: 'read', xdai: xdaiWords(balances.xdai), xbzz: bzzWords(balances.xbzz) }
    } catch {
      wallet = { state: 'unreadable' }
    } finally {
      cancel()
    }
  }

  async function read (): Promise<StorageView> {
    const address = deps.address()
    await Promise.all([address === undefined ? Promise.resolve() : readWallet(address), deps.node.state().state === 'ready' ? readBatches() : Promise.resolve()])
    changed()
    return view()
  }

  /** Follows the batch of a purchase until the network knows it, so the page's countdown ends on what the node says. */
  function watch (): void {
    watching?.()
    const until = now() + WATCH_FOR_MS
    const step = (): void => {
      void readBatches().then(() => {
        changed()
        if (stamps.some((stamp) => stamp.usable) || now() >= until) {
          boughtAt = undefined
          changed()
          return
        }
        watching = later(step, WATCH_EVERY_MS)
      }).catch((error: unknown) => { console.error('[swarm-storage] following the new batch failed:', error) })
    }
    watching = later(step, WATCH_EVERY_MS)
  }

  /** The node ready for a request, or the words that say why not. */
  async function nodeReady (): Promise<string | undefined> {
    return nodeUnreadyWords(await deps.node.ensure())
  }

  async function fetchQuote (sizeId: string, days: number): Promise<{ quote: Quote } | { problem: string, outcome: PurchaseOutcome }> {
    const choice = SIZES.find((size) => size.id === sizeId)
    if (choice === undefined || !DURATIONS.includes(days) || choice.depth < MIN_DEPTH) return { problem: 'That size or duration is not offered.', outcome: 'failed' }
    const why = await nodeReady()
    if (why !== undefined) return { problem: why, outcome: 'not-ready' }
    const address = deps.address()
    try {
      const response = await deps.fetch(`${deps.node.endpoint()}/v0/storage/quote?depth=${String(choice.depth)}&days=${String(days)}`, { signal: AbortSignal.timeout(QUOTE_TIMEOUT_MS) })
      if (!response.ok) return { problem: `The node could not price this${await reasonOf(response).then((text) => text === '' ? '' : `: ${text}`)}.`, outcome: 'not-ready' }
      const quote = parseQuote(await response.json())
      if (quote === undefined) return { problem: 'The node answered with a price this browser does not understand.', outcome: 'not-ready' }
      if (address === undefined || quote.walletAddress !== address) return { problem: "The node's wallet is not the one the browser knows. Nothing was bought.", outcome: 'not-ready' }
      // The gate lets the node spend what depth and amount per chunk come to, so the price the person is shown must be that, for the size and days asked.
      if (quote.depth !== choice.depth || quote.days !== days || quote.planCostPlur !== planCost(quote.amountPerChunk, quote.depth)) return { problem: PRICE_DOES_NOT_ADD_UP, outcome: 'quote-refused' }
      return { quote }
    } catch {
      return { problem: 'The node did not answer. Try again in a moment.', outcome: 'not-ready' }
    }
  }

  /** Runs `body` as the one thing the person is doing, or answers that something already is. */
  async function only (body: () => Promise<void>): Promise<StorageView> {
    if (working) {
      end('busy', 'Something else is being done with the storage. Wait for it to end.')
      changed()
      return view()
    }
    working = true
    try {
      await body()
    } finally {
      working = false
      changed()
    }
    return view()
  }

  return {
    view,
    read,
    reading: () => ({ purchases: { ...outcomes }, batch: leadState(stamps) }),
    async start () {
      problem = (await nodeReady()) ?? undefined
      return await read()
    },
    async quote (size, days) {
      return await only(async () => {
        phase = 'quoting'
        problem = undefined
        changed()
        const found = await fetchQuote(size, days)
        phase = 'idle'
        if ('quote' in found) quoted = { size, days, quote: found.quote }
        else {
          problem = found.problem
          if (found.outcome === 'quote-refused') outcomes[found.outcome] += 1
        }
      })
    },
    async buy (size, days, confirm) {
      return await only(async () => {
        problem = undefined
        phase = 'quoting'
        changed()
        const found = await fetchQuote(size, days)
        if (!('quote' in found)) { phase = 'idle'; end(found.outcome, found.problem); return }
        const { quote } = found
        quoted = { size, days, quote }
        const offered = quoteView(size, days, quote)
        if (!offered.buyable) { phase = 'idle'; end('not-funded', offered.shortfall ?? 'The wallet does not hold enough to pay for this.'); return }
        phase = 'confirming'
        changed()
        const label = SIZES.find((choice) => choice.id === size)?.label ?? ''
        const sure = await confirm({ size: `${label}, holds about ${sizeWords(effectiveBytes(quote.depth))}`, days: quote.days, cost: bzzWords(planCost(quote.amountPerChunk, quote.depth)), fees: xdaiWords(quote.gasReserveWei), wallet: quote.walletAddress })
        if (!sure) { phase = 'idle'; end('declined'); return }
        const opened = deps.gate.open({ kind: 'buy', depth: quote.depth, amountPerChunk: quote.amountPerChunk, immutable: true })
        if (!opened) { phase = 'idle'; end('busy', 'Another purchase is still being paid for.'); return }
        phase = 'buying'
        changed()
        try {
          const url = `${deps.node.endpoint()}/v0/storage/buy?depth=${String(quote.depth)}&amountPerChunk=${quote.amountPerChunk.toString()}&immutable=true`
          const response = await deps.fetch(url, { method: 'POST', signal: AbortSignal.timeout(BUY_TIMEOUT_MS) })
          const id = response.status === 201 ? batchIdOf(await response.json().catch(() => undefined)) : undefined
          if (id === undefined) {
            phase = 'idle'
            const why = await reasonOf(response)
            end('node-refused', `The node did not buy the storage${why === '' ? '' : `: ${why}`}. Check the batches below in a few minutes before trying again.`)
            return
          }
          end('bought')
          boughtAt = now()
          phase = 'idle'
          quoted = undefined
          await readBatches()
          watch()
        } catch {
          phase = 'idle'
          end('failed', 'The purchase did not finish. The payment may still go through: check the batches below in a few minutes before trying again.')
        } finally {
          deps.gate.close()
        }
      })
    }
  }
}
