// A client of the Boltz API for submarine swaps (on-chain Bitcoin in, a Lightning payment out), over an injected `fetch`: the fees and
// limits of the pair, the creation of a swap and its status. Every answer is read strictly under a size cap and a time limit, an
// amount is a whole number of satoshis, and a request that is not well formed is refused here, before anything is sent. What an
// answer means for the person's coins is decided by the row that asks, never here.

import { createBoundedFetch } from '../../../payments/clients/bounded-fetch.js'
import type { BoundedCall, BoundedFetch, RequestFailure } from '../../../payments/clients/bounded-fetch.js'

export type BoltzFetch = BoundedFetch
export type BoltzCall = BoundedCall

/** The service the Boltz node asks: the one server the package's declaration names. */
export const BOLTZ_ENDPOINT = 'https://api.boltz.exchange'

/** No amount of bitcoin is more satoshis than this, so a larger number is not an amount. */
const MAX_SATS = 2_100_000_000_000_000
const MAX_MINER_FEE_SATS = 10_000_000
const MAX_HEIGHT = 2_000_000_000
const MAX_INVOICE_CHARS = 4096
/** A Taproot leaf of a swap is a few dozen bytes; this is the room the client gives it. */
const MAX_LEAF_HEX = 400
const SCRIPT_VERSION = 192

export class BoltzError extends Error {
  override readonly name = 'BoltzError'
  constructor(readonly failure: RequestFailure, message: string) { super(message) }
}

/** The Bitcoin-to-Bitcoin pair a submarine swap is made on. */
export interface SubmarinePair {
  /** The hash of the pair's terms: sent with a swap, it makes the service refuse a swap if the terms changed. */
  readonly hash: string
  readonly minimalSats: number
  readonly maximalSats: number
  /** Thousandths of a percent of the invoice amount: 100 is 0.1 %. */
  readonly feeMilliPercent: number
  readonly minerFeeSats: number
}

export interface SubmarineRequest {
  readonly invoice: string
  /** The 33-byte compressed key the refund will be signed with, as lowercase hex. */
  readonly refundPublicKey: string
  readonly pairHash: string
}

export interface TreeLeaf {
  readonly version: number
  /** The leaf's script, as lowercase hex. */
  readonly output: string
}

/** A swap as the service made it: nothing of it is trusted yet, only well formed. */
export interface SubmarineSwap {
  readonly id: string
  readonly bip21: string
  readonly address: string
  readonly swapTree: { readonly claimLeaf: TreeLeaf, readonly refundLeaf: TreeLeaf }
  /** The service's 33-byte key, as lowercase hex. */
  readonly claimPublicKey: string
  readonly timeoutBlockHeight: number
  /** Satoshis the lockup must hold. */
  readonly expectedAmount: number
}

export interface SwapStatus {
  /** The service's own word for where the swap is (`transaction.mempool`, `invoice.paid`, `swap.expired`...): read by the one that follows it. */
  readonly status: string
}

export interface BoltzOptions {
  readonly fetch: BoltzFetch
  /** The service's origin, without a trailing slash. */
  readonly endpoint: string
  readonly attemptMs?: number
  readonly now?: () => number
}

export interface BoltzClient {
  pairs: (call?: BoltzCall) => Promise<SubmarinePair>
  createSubmarine: (request: SubmarineRequest, call?: BoltzCall) => Promise<SubmarineSwap>
  /** The status of swap `id`, or null when the service does not know it. */
  swapStatus: (id: string, call?: BoltzCall) => Promise<SwapStatus | null>
}

const PAIR_HASH = /^[0-9a-f]{64}$/
const COMPRESSED_KEY = /^0[23][0-9a-f]{64}$/
const SWAP_ID = /^[A-Za-z0-9]{6,32}$/
const STATUS = /^[A-Za-z][A-Za-z.]{0,63}$/
const INVOICE = /^ln[a-z0-9]{1,4090}$/
const ADDRESS = /^[a-z0-9]{14,90}$/
const BIP21 = /^bitcoin:[A-Za-z0-9]{14,90}\?[\x21-\x7e]{1,300}$/

const unavailable = (why: string): BoltzError => new BoltzError('unavailable', why)
const invalid = (why: string): BoltzError => new BoltzError('invalid', why)

const record = (value: unknown, what: string): Record<string, unknown> => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw unavailable(`the service answered ${what} that is not an object`)
  return value as Record<string, unknown>
}

function whole(value: unknown, min: number, max: number, what: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < min || value > max) throw unavailable(`the service answered ${what} that is not a whole number in range`)
  return value
}

function text(value: unknown, pattern: RegExp, what: string): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw unavailable(`the service answered ${what} that is not valid`)
  return value
}

/** A fee rate in percent, as a whole number of thousandths of a percent: a rate with more places than that is not one this client reads. */
function milliPercent(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 100) throw unavailable('the service answered a fee rate that is not a percentage')
  const thousandths = Math.round(value * 1000)
  if (Math.abs(value * 1000 - thousandths) > 1e-6) throw unavailable('the service answered a fee rate with more places than this client reads')
  return thousandths
}

function pairOf(value: unknown): SubmarinePair {
  const pair = record(record(record(value, 'pairs')['BTC'], 'the BTC pairs')['BTC'], 'the BTC pair')
  const limits = record(pair['limits'], 'limits')
  const fees = record(pair['fees'], 'fees')
  const minimalSats = whole(limits['minimal'], 1, MAX_SATS, 'a minimal amount')
  const maximalSats = whole(limits['maximal'], minimalSats, MAX_SATS, 'a maximal amount')
  return {
    hash: text(pair['hash'], PAIR_HASH, 'a pair hash'),
    minimalSats,
    maximalSats,
    feeMilliPercent: milliPercent(fees['percentage']),
    minerFeeSats: whole(fees['minerFees'], 0, MAX_MINER_FEE_SATS, 'a miner fee')
  }
}

function leafOf(value: unknown, what: string): TreeLeaf {
  const leaf = record(value, what)
  const output = text(leaf['output'], /^(?:[0-9a-f]{2})+$/, `${what} script`)
  if (output.length > MAX_LEAF_HEX) throw unavailable(`the service answered ${what} longer than the limit`)
  if (leaf['version'] !== SCRIPT_VERSION) throw unavailable(`the service answered ${what} of a script version this client does not read`)
  return { version: SCRIPT_VERSION, output }
}

function swapOf(value: unknown): SubmarineSwap {
  const body = record(value, 'a swap')
  const tree = record(body['swapTree'], 'a swap tree')
  return {
    id: text(body['id'], SWAP_ID, 'a swap id'),
    bip21: text(body['bip21'], BIP21, 'a payment link'),
    address: text(body['address'], ADDRESS, 'an address'),
    swapTree: { claimLeaf: leafOf(tree['claimLeaf'], 'the claim leaf'), refundLeaf: leafOf(tree['refundLeaf'], 'the refund leaf') },
    claimPublicKey: text(body['claimPublicKey'], COMPRESSED_KEY, 'a claim key'),
    timeoutBlockHeight: whole(body['timeoutBlockHeight'], 1, MAX_HEIGHT, 'a timeout height'),
    expectedAmount: whole(body['expectedAmount'], 1, MAX_SATS, 'an expected amount')
  }
}

function requestBody(request: SubmarineRequest): string {
  if (typeof request.invoice !== 'string' || !INVOICE.test(request.invoice) || request.invoice.length > MAX_INVOICE_CHARS) throw invalid('not an invoice')
  if (typeof request.refundPublicKey !== 'string' || !COMPRESSED_KEY.test(request.refundPublicKey)) throw invalid('not a compressed public key')
  if (typeof request.pairHash !== 'string' || !PAIR_HASH.test(request.pairHash)) throw invalid('not a pair hash')
  return JSON.stringify({ from: 'BTC', to: 'BTC', invoice: request.invoice, refundPublicKey: request.refundPublicKey, pairHash: request.pairHash })
}

export function createBoltzClient({ fetch, endpoint, attemptMs, now }: BoltzOptions): BoltzClient {
  const request = createBoundedFetch({
    fetch,
    error: (failure, message) => new BoltzError(failure, message),
    isError: (value): value is BoltzError => value instanceof BoltzError,
    // The service answers a request it will not take with a 4xx of its own; a 404 is an id it does not know, a 429 a limit that lifts.
    refusedStatuses: [400, 401, 403, 409, 422],
    ...(attemptMs === undefined ? {} : { attemptMs }),
    ...(now === undefined ? {} : { now })
  })

  const json = (body: string): unknown => {
    try { return JSON.parse(body) } catch { throw unavailable('the service answered what is not JSON') }
  }

  return {
    async pairs(call) {
      const body = await request(`${endpoint}/v2/swap/submarine`, { method: 'GET', headers: { accept: 'application/json' } }, call)
      if (body === null) throw unavailable('the service has no submarine pairs')
      return pairOf(json(body))
    },
    async createSubmarine(swap, call) {
      const body = await request(`${endpoint}/v2/swap/submarine`, { method: 'POST', headers: { accept: 'application/json', 'content-type': 'application/json' }, body: requestBody(swap) }, call)
      if (body === null) throw unavailable('the service has no such endpoint')
      return swapOf(json(body))
    },
    async swapStatus(id, call) {
      if (typeof id !== 'string' || !SWAP_ID.test(id)) throw invalid('not a swap id')
      const body = await request(`${endpoint}/v2/swap/${id}`, { method: 'GET', headers: { accept: 'application/json' } }, call)
      if (body === null) return null
      return { status: text(record(json(body), 'a status')['status'], STATUS, 'a status') }
    }
  }
}
