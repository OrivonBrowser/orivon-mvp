// A client of the THORNode API (the node ninerealms runs for THORChain), over an injected `fetch`: a swap quote, the inbound
// addresses and the status of a deposit. Every answer is read strictly under a size cap and a time limit, and an amount is a
// bigint of THORChain's own units (eight decimals whatever the asset), never a number. A request that is not well formed is
// refused here, before anything is sent.

export type ThornodeFetch = (url: string, init?: RequestInit) => Promise<Response>

/** The node asked unless a test build names another. */
export const THORNODE_ENDPOINT = 'https://thornode.ninerealms.com'
/** The largest answer read from the node. */
export const MAX_RESPONSE_BYTES = 1024 * 1024
/** Time the node gets to answer one request when the call names no deadline. */
export const ATTEMPT_MS = 12_000
/** The inbound addresses and the outbound transactions this client keeps; more than the first is not an answer, more than the second is cut. */
export const MAX_INBOUND_ADDRESSES = 64
export const MAX_OUT_TXS = 16
/** Digits of an amount: THORChain's units fit in 64 bits, and a product of two of them stays inside 256. */
const MAX_AMOUNT_DIGITS = 24
const MAX_SECONDS = 365 * 24 * 3600
const MAX_BPS = 1_000_000

export type ThornodeFailure = 'invalid' | 'unavailable' | 'limit'

export class ThornodeError extends Error {
  override readonly name = 'ThornodeError'
  constructor(readonly failure: ThornodeFailure, message: string) { super(message) }
}

/** What a swap is asked for. The destination and the refund address are sent only when given: a quote that names neither tells the node nothing of who pays. */
export interface SwapQuoteRequest {
  /** THORChain's asset notation, upper case: `BTC.BTC`, `ETH.USDC-0XA0B8...`. */
  readonly from: string
  readonly to: string
  /** Units of `from`, in THORChain's eight decimals. */
  readonly amount: bigint
  readonly destination?: string
  readonly refundAddress?: string
  readonly toleranceBps?: number
}

export interface SwapFees {
  readonly asset: string
  readonly affiliate: bigint
  readonly outbound: bigint
  readonly liquidity: bigint
  readonly total: bigint
  readonly slippageBps: number
  readonly totalBps: number
}

/** A quote as the node gave it: nothing of it is trusted yet, only well formed. */
export interface SwapQuote {
  readonly expectedAmountOut: bigint
  readonly fees: SwapFees
  /** Milliseconds since the epoch. */
  readonly expiresAt: number
  readonly inboundAddress: string | null
  readonly router: string | null
  /** Present only when the request named a destination. */
  readonly memo: string | null
  readonly dustThreshold: bigint | null
  readonly recommendedMinAmountIn: bigint | null
  readonly recommendedGasRate: bigint | null
  readonly gasRateUnits: string | null
  readonly inboundConfirmationSeconds: number
  readonly outboundDelaySeconds: number
  readonly totalSwapSeconds: number
}

export interface InboundAddress {
  readonly chain: string
  readonly address: string | null
  readonly router: string | null
  readonly halted: boolean
  readonly globalTradingPaused: boolean
  readonly chainTradingPaused: boolean
  readonly chainLpActionsPaused: boolean
  readonly gasRate: bigint | null
  readonly gasRateUnits: string | null
  readonly outboundFee: bigint | null
  readonly dustThreshold: bigint | null
}

export type OutKind = 'out' | 'refund' | 'other'

export interface OutTx {
  readonly id: string
  readonly chain: string
  readonly toAddress: string
  readonly asset: string
  readonly amount: bigint
  /** From the memo the node reports: only the destination chain shows whether it is true. */
  readonly kind: OutKind
}

export interface PlannedOutTx {
  readonly chain: string
  readonly toAddress: string
  readonly asset: string
  readonly amount: bigint
  readonly refund: boolean
}

/** What the node says of a deposit's progress; a claim, to be checked on the destination chain. */
export interface DepositStatus {
  readonly inboundObserved: boolean
  readonly inboundFinalised: boolean
  readonly swapPending: boolean
  readonly swapFinalised: boolean
  readonly outboundSigned: boolean
  readonly plannedOutTxs: readonly PlannedOutTx[]
  readonly outTxs: readonly OutTx[]
}

export interface ThornodeOptions {
  readonly fetch: ThornodeFetch
  /** The node's origin, without a trailing slash. */
  readonly endpoint: string
  readonly attemptMs?: number
  readonly now?: () => number
}

export interface ThornodeCall {
  readonly signal?: AbortSignal
  /** When the call must be over (milliseconds since the epoch). */
  readonly deadlineAt?: number
}

export interface ThornodeClient {
  quote: (request: SwapQuoteRequest, call?: ThornodeCall) => Promise<SwapQuote>
  inboundAddresses: (call?: ThornodeCall) => Promise<readonly InboundAddress[]>
  /** The status of the deposit `hash`, or null when the node has not seen it. */
  depositStatus: (hash: string, call?: ThornodeCall) => Promise<DepositStatus | null>
}

const ASSET = /^[A-Z0-9]{2,8}\.[A-Z0-9]{1,16}(?:-[A-Z0-9]{3,64})?$/
const ADDRESS = /^[A-Za-z0-9]{10,100}$/
const ROUTER = /^0x[0-9a-fA-F]{40}$/
const CHAIN = /^[A-Z0-9]{2,8}$/
const DIGITS = new RegExp(`^\\d{1,${String(MAX_AMOUNT_DIGITS)}}$`)
const HASH = /^(?:0x)?([0-9a-fA-F]{64})$/
const OUT_ID = /^[0-9A-Za-z]{16,128}$/
const UNITS = /^[A-Za-z0-9_-]{1,32}$/
const MEMO = /^[\x20-\x7e]{1,250}$/

const unavailable = (why: string): ThornodeError => new ThornodeError('unavailable', why)
const invalid = (why: string): ThornodeError => new ThornodeError('invalid', why)

const record = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable(`the node answered ${what} that is not an object`)
  return value as Record<string, unknown>
}

function amountOf(value: unknown, what: string): bigint {
  if (typeof value !== 'string' || !DIGITS.test(value)) throw unavailable(`the node answered ${what} that is not an amount`)
  return BigInt(value)
}

const optionalAmount = (value: unknown, what: string): bigint | null => value === undefined || value === null || value === '' ? null : amountOf(value, what)

function countOf(value: unknown, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0 || value > max) throw unavailable(`the node answered ${what} that is not a count`)
  return value
}

/** A count the node leaves out when it is zero. */
const optionalCount = (value: unknown, max: number, what: string): number => value === undefined || value === null ? 0 : countOf(value, max, what)

function textOf(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw unavailable(`the node answered ${what} that is not valid`)
  return value
}

const optionalText = (value: unknown, pattern: RegExp, what: string): string | null => value === undefined || value === null || value === '' ? null : textOf(value, pattern, what)

function flag(value: unknown, what: string): boolean {
  if (typeof value !== 'boolean') throw unavailable(`the node answered ${what} that is not a flag`)
  return value
}

function quoteOf(value: unknown): SwapQuote {
  const body = record(value, 'a quote')
  const fees = record(body['fees'], 'fees')
  return {
    expectedAmountOut: amountOf(body['expected_amount_out'], 'an expected amount'),
    fees: {
      asset: textOf(fees['asset'], ASSET, 'a fee asset'),
      affiliate: optionalAmount(fees['affiliate'], 'an affiliate fee') ?? 0n,
      outbound: optionalAmount(fees['outbound'], 'an outbound fee') ?? 0n,
      liquidity: amountOf(fees['liquidity'], 'a liquidity fee'),
      total: amountOf(fees['total'], 'a total fee'),
      slippageBps: countOf(fees['slippage_bps'], MAX_BPS, 'a slippage'),
      totalBps: countOf(fees['total_bps'], MAX_BPS, 'a total fee rate')
    },
    expiresAt: countOf(body['expiry'], 9_000_000_000, 'an expiry') * 1000,
    inboundAddress: optionalText(body['inbound_address'], ADDRESS, 'an inbound address'),
    router: optionalText(body['router'], ROUTER, 'a router'),
    memo: optionalText(body['memo'], MEMO, 'a memo'),
    dustThreshold: optionalAmount(body['dust_threshold'], 'a dust threshold'),
    recommendedMinAmountIn: optionalAmount(body['recommended_min_amount_in'], 'a minimum amount'),
    recommendedGasRate: optionalAmount(body['recommended_gas_rate'], 'a gas rate'),
    gasRateUnits: optionalText(body['gas_rate_units'], UNITS, 'gas rate units'),
    inboundConfirmationSeconds: optionalCount(body['inbound_confirmation_seconds'], MAX_SECONDS, 'a confirmation time'),
    outboundDelaySeconds: optionalCount(body['outbound_delay_seconds'], MAX_SECONDS, 'an outbound delay'),
    totalSwapSeconds: optionalCount(body['total_swap_seconds'], MAX_SECONDS, 'a swap time')
  }
}

/** A vault the node lists whose shape is wrong is left out: a chain that cannot be read is a chain not offered, never a guess. */
function inboundOf(value: unknown): InboundAddress | undefined {
  try {
    const body = record(value, 'an inbound address')
    return {
      chain: textOf(body['chain'], CHAIN, 'a chain'),
      address: optionalText(body['address'], ADDRESS, 'a vault address'),
      router: optionalText(body['router'], ROUTER, 'a router'),
      halted: flag(body['halted'], 'a halted flag'),
      globalTradingPaused: flag(body['global_trading_paused'], 'a trading pause'),
      chainTradingPaused: flag(body['chain_trading_paused'], 'a chain pause'),
      chainLpActionsPaused: flag(body['chain_lp_actions_paused'], 'a liquidity pause'),
      gasRate: optionalAmount(body['gas_rate'], 'a gas rate'),
      gasRateUnits: optionalText(body['gas_rate_units'], UNITS, 'gas rate units'),
      outboundFee: optionalAmount(body['outbound_fee'], 'an outbound fee'),
      dustThreshold: optionalAmount(body['dust_threshold'], 'a dust threshold')
    }
  } catch (error) {
    if (error instanceof ThornodeError) return undefined
    throw error
  }
}

function coinOf(value: unknown): { readonly asset: string, readonly amount: bigint } {
  const coin = record(value, 'a coin')
  return { asset: textOf(coin['asset'], ASSET, 'a coin asset'), amount: amountOf(coin['amount'], 'a coin amount') }
}

function kindOf(memo: unknown): OutKind {
  if (typeof memo !== 'string') return 'other'
  const head = memo.split(':', 1)[0]?.toUpperCase()
  return head === 'REFUND' ? 'refund' : head === 'OUT' ? 'out' : 'other'
}

function outTxOf(value: unknown): OutTx | undefined {
  try {
    const tx = record(value, 'an outbound transaction')
    const coins = tx['coins']
    if (!Array.isArray(coins) || coins.length === 0) return undefined
    const coin = coinOf(coins[0])
    return { id: textOf(tx['id'], OUT_ID, 'an outbound transaction id'), chain: textOf(tx['chain'], CHAIN, 'a chain'), toAddress: textOf(tx['to_address'], ADDRESS, 'an address'), ...coin, kind: kindOf(tx['memo']) }
  } catch (error) {
    if (error instanceof ThornodeError) return undefined
    throw error
  }
}

function plannedOutOf(value: unknown): PlannedOutTx | undefined {
  try {
    const tx = record(value, 'a planned outbound transaction')
    return { chain: textOf(tx['chain'], CHAIN, 'a chain'), toAddress: textOf(tx['to_address'], ADDRESS, 'an address'), ...coinOf(tx['coin']), refund: tx['refund'] === true }
  } catch (error) {
    if (error instanceof ThornodeError) return undefined
    throw error
  }
}

function listOf<T>(value: unknown, read: (entry: unknown) => T | undefined, what: string): T[] {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value)) throw unavailable(`the node answered ${what} that is not a list`)
  if (value.length > MAX_OUT_TXS) throw new ThornodeError('limit', `the node listed more ${what} than the limit`)
  return value.map(read).filter((entry): entry is T => entry !== undefined)
}

const done = (stage: unknown): boolean => typeof stage === 'object' && stage !== null && (stage as Record<string, unknown>)['completed'] === true

function statusOf(value: unknown): DepositStatus {
  const body = record(value, 'a status')
  const stages = record(body['stages'], 'stages')
  const swap = stages['swap_status']
  return {
    inboundObserved: done(stages['inbound_observed']),
    inboundFinalised: done(stages['inbound_finalised']),
    swapPending: typeof swap === 'object' && swap !== null && (swap as Record<string, unknown>)['pending'] === true,
    swapFinalised: done(stages['swap_finalised']),
    outboundSigned: done(stages['outbound_signed']),
    plannedOutTxs: listOf(body['planned_out_txs'], plannedOutOf, 'planned transactions'),
    outTxs: listOf(body['out_txs'], outTxOf, 'outbound transactions')
  }
}

/** Reads the body up to the cap; a longer answer is cancelled and is not an answer. */
async function bodyOf(response: Response): Promise<string> {
  const reader = response.body?.getReader()
  if (reader === undefined) return ''
  const chunks: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done: finished, value } = await reader.read()
    if (finished) break
    size += value.byteLength
    if (size > MAX_RESPONSE_BYTES) {
      await reader.cancel().catch(() => {})
      throw unavailable('the node answered more than the limit')
    }
    chunks.push(value)
  }
  const all = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) { all.set(chunk, at); at += chunk.byteLength }
  return new TextDecoder().decode(all)
}

function queryOf(request: SwapQuoteRequest): string {
  if (!ASSET.test(request.from) || !ASSET.test(request.to)) throw invalid('not an asset')
  if (request.from === request.to) throw invalid('the same asset on both sides')
  if (typeof request.amount !== 'bigint' || request.amount <= 0n || !DIGITS.test(request.amount.toString())) throw invalid('not an amount')
  const params = new URLSearchParams({ from_asset: request.from, to_asset: request.to, amount: request.amount.toString() })
  if (request.destination !== undefined) {
    if (!ADDRESS.test(request.destination)) throw invalid('not an address')
    params.set('destination', request.destination)
  }
  if (request.refundAddress !== undefined) {
    if (request.destination === undefined || !ADDRESS.test(request.refundAddress)) throw invalid('not a refund address')
    params.set('refund_address', request.refundAddress)
  }
  if (request.toleranceBps !== undefined) {
    if (!Number.isSafeInteger(request.toleranceBps) || request.toleranceBps < 0 || request.toleranceBps > 10_000) throw invalid('not a tolerance')
    params.set('tolerance_bps', String(request.toleranceBps))
  }
  return params.toString()
}

export function createThornodeClient({ fetch, endpoint, attemptMs = ATTEMPT_MS, now = Date.now }: ThornodeOptions): ThornodeClient {
  /** The body of a 2xx, `null` for a 404, a failure for anything else. */
  async function get(path: string, call: ThornodeCall | undefined): Promise<string | null> {
    const limitMs = call?.deadlineAt === undefined ? attemptMs : Math.max(1, Math.min(attemptMs, call.deadlineAt - now()))
    const signal = call?.signal === undefined ? AbortSignal.timeout(limitMs) : AbortSignal.any([call.signal, AbortSignal.timeout(limitMs)])
    try {
      const response = await fetch(`${endpoint}${path}`, { method: 'GET', headers: { accept: 'application/json' }, signal })
      if (!response.ok) {
        // Not waited for: a body nobody reads is closed in the background.
        void response.body?.cancel().catch(() => {})
        if (response.status === 404) return null
        if (response.status === 400) throw invalid('the node refused the request')
        throw unavailable(`the node answered ${String(response.status)}`)
      }
      return await bodyOf(response)
    } catch (error) {
      if (error instanceof ThornodeError) throw error
      if (call?.signal?.aborted === true) throw call.signal.reason ?? error
      throw unavailable('the node could not be reached')
    }
  }

  const json = (text: string): unknown => {
    try { return JSON.parse(text) } catch { throw unavailable('the node answered what is not JSON') }
  }

  return {
    async quote(request, call) {
      const text = await get(`/thorchain/quote/swap?${queryOf(request)}`, call)
      if (text === null) throw unavailable('the node has no such quote')
      return quoteOf(json(text))
    },
    async inboundAddresses(call) {
      const text = await get('/thorchain/inbound_addresses', call)
      if (text === null) throw unavailable('the node has no inbound addresses')
      const list = json(text)
      if (!Array.isArray(list)) throw unavailable('the node answered inbound addresses that are not a list')
      if (list.length > MAX_INBOUND_ADDRESSES) throw unavailable('the node listed more vaults than the limit')
      return list.map(inboundOf).filter((entry): entry is InboundAddress => entry !== undefined)
    },
    async depositStatus(hash, call) {
      const match = HASH.exec(hash)
      if (match === null) throw invalid('not a transaction id')
      const text = await get(`/thorchain/tx/status/${(match[1] ?? '').toUpperCase()}`, call)
      return text === null ? null : statusOf(json(text))
    }
  }
}
