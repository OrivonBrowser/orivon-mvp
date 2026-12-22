// What a payment facilitator may ask the person's Account to sign for one leg, and the bounds each request is held to. The quote
// fixed the contracts a signature may go to and how many signatures there are; the answer after Pay only fills them in. A request is
// a transaction on the chain of the coin or token that goes in, to a contract the quote named, moving at most what the quote took in;
// an approval, by the token's own `approve` or by Permit2's, is of the token that goes in, to a named spender, for at most that amount.
// Anything else, a signature of a message or of typed data (a Permit) among them, is refused here and the Account is never asked. A leg
// paid by a Bitcoin deposit signs no Ethereum call: its one step is read by `readDeposit`. Pure.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { PERMIT2 } from '../wallet/eth/eth-known.js'
import { MULTICALL3 } from '../wallet/eth/eth-token-calls.js'
import { decodeApprove } from '../wallet/eth/thorchain-calls.js'
import { isPinnedContract } from '../wallet/eth/tokens.js'
import { parseAddress, toChecksumAddress } from '../wallet/sign-payloads/eth-address.js'
import { readDirectAsset } from './assets.js'
import type { PreparedDeposit } from './facilitator.js'
import { MAX_BTC_FEE_RATE } from './fees.js'
import type { AssetRef } from './types.js'
import { MAX_UNITS } from './units.js'

export const MAX_SIGN_STEPS = 4
/** The most calldata one request may carry. */
export const MAX_STEP_DATA_BYTES = 4096

/** One signature the facilitator asks for, as the browser will ask the Account for it. */
export interface SignStep {
  readonly chainId: number
  /** EIP-55. */
  readonly to: string
  readonly value: bigint
  readonly data: Uint8Array
}

/** Why an answer's steps were refused; each is a fixed word of this file, and none is taken from the answer. */
export type StepRefusal =
  | 'not-steps' | 'count' | 'wait-position' | 'not-a-transaction' | 'wrong-chain' | 'foreign-contract' | 'bad-value' | 'value-too-high' | 'early-value' | 'early-call'
  | 'token-call' | 'approval-too-high' | 'approval-spender' | 'approval-spenders' | 'approval-until' | 'permit2-alone' | 'bad-data'

/** What the quote fixed for the leg. */
export interface StepBounds {
  readonly from: AssetRef
  /** Units of `from` the leg takes in: the most any request may move or approve, all of them together for the coin. */
  readonly input: bigint
  /** The contracts the quote named, EIP-55. */
  readonly contracts: readonly string[]
  /** How many signatures the quote said it needs. */
  readonly signs: number
  /** When the quote ends, in milliseconds since the epoch: no Permit2 allowance may last longer. */
  readonly until: number
}

export type StepsRead = { readonly ok: true, readonly steps: readonly SignStep[], readonly waits: boolean } | { readonly ok: false, readonly reason: StepRefusal }

const refuse = (reason: StepRefusal): StepsRead => ({ ok: false, reason })
const DECIMAL = /^\d{1,60}$/
const HEX_DATA = /^0x(?:[0-9a-fA-F]{2})*$/
const sameAddress = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase()
const record = (value: unknown): Record<string, unknown> | undefined => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : undefined

/** An address as EIP-55 text, or undefined for anything that is not one. */
export function checksumOf (text: unknown): string | undefined {
  const bytes = parseAddress(text)
  return bytes === null || bytes.every((byte) => byte === 0) ? undefined : toChecksumAddress(bytes)
}

/** The contracts a quote named, as EIP-55 text without repeats; undefined when one is not an address or there are none or too many. */
export function readContracts (raw: unknown): readonly string[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 8) return undefined
  const named = raw.map(checksumOf)
  if (named.some((address) => address === undefined)) return undefined
  return [...new Set(named as string[])]
}

/**
 * Whether a quote names, as a contract of its own, one no leg may call: a pinned token (the token that goes in is the exception, because the
 * approval of it is a request to it) or Multicall3, which runs any call it is handed. Permit2 and a protocol's router may be named; what a
 * request to them may say is `holdRequest`'s.
 */
export function namesKnownContract (contracts: readonly string[], inToken: string | undefined): boolean {
  return contracts.some((named) => (inToken === undefined || !sameAddress(named, inToken)) && (isPinnedContract(named) || sameAddress(named, MULTICALL3)))
}

/**
 * The calls that hand out a right over a holding (approvals, transfers, a permit), by their four-byte selector. Whatever contract they are
 * sent to, they pass only as the one bounded approval of the token that goes in.
 */
const ALLOWANCE_SELECTORS: ReadonlySet<string> = new Set([
  '095ea7b3', // approve
  '39509351', // increaseAllowance
  'a22cb465', // setApprovalForAll
  'a9059cbb', // transfer
  '23b872dd', // transferFrom
  'd505accf', // permit
  '87517c45' // Permit2 approve
])

const selectorOf = (data: Uint8Array): string => data.length < 4 ? '' : bytesToHex(data.subarray(0, 4))

/** Permit2's `approve(address token, address spender, uint160 amount, uint48 expiration)`, or null for calldata that is not exactly it. */
function decodePermit2Approve (data: Uint8Array): { readonly token: string, readonly spender: string, readonly amount: bigint, readonly expiration: bigint } | null {
  if (data.length !== 4 + 4 * 32 || selectorOf(data) !== '87517c45') return null
  const word = (at: number): Uint8Array => data.subarray(4 + at * 32, 4 + (at + 1) * 32)
  const zeroes = (bytes: Uint8Array, count: number): boolean => bytes.subarray(0, count).every((byte) => byte === 0)
  if (!zeroes(word(0), 12) || !zeroes(word(1), 12) || !zeroes(word(2), 12) || !zeroes(word(3), 26)) return null
  return { token: `0x${bytesToHex(word(0).subarray(12))}`, spender: `0x${bytesToHex(word(1).subarray(12))}`, amount: BigInt(`0x${bytesToHex(word(2))}`), expiration: BigInt(`0x${bytesToHex(word(3))}`) }
}

/** A spender an approval may name: a contract the quote named that is no token, or the refusal of it. */
function spenderOf (address: string, bounds: StepBounds): string | undefined {
  const spender = checksumOf(address)
  return spender !== undefined && !isPinnedContract(spender) && bounds.contracts.some((named) => sameAddress(named, spender)) ? spender : undefined
}

/** How far a leg's requests have come when the next is judged. */
export interface SignProgress {
  readonly signs: number
  /** Coin moved so far. */
  readonly moved: bigint
  /** The one spender the approvals of the token that goes in have named. */
  readonly spender: string | undefined
  /** The one spender Permit2's approvals have named. */
  readonly granted: string | undefined
  /** Set from an approval of the token to Permit2 until Permit2's own approval follows it. */
  readonly owed: boolean
}

/** Nothing asked yet. */
export const NO_PROGRESS: SignProgress = { signs: 0, moved: 0n, spender: undefined, granted: undefined, owed: false }

/**
 * The rules one request is held to; `before` is what the requests ahead of it came to. It answers the progress after the request, or a fixed
 * word. The coin that goes in is moved by the last request alone, for no more than the leg takes in all together; a token that goes in is
 * moved by no request of value. Before the last request of a token leg only two calls pass, each an approval of the token that goes in for at
 * most what the leg takes in, to a named spender that is no token, one for each of the two: the token's `approve`, and Permit2's `approve`,
 * which may not outlast the quote and passes only when every token approval of the leg names Permit2. Permit2 is the first one's spender only when the second follows. Any other call on Permit2 or a pinned
 * token, and any other call that hands out a right over a holding, is refused.
 */
export function holdRequest (request: SignStep, before: SignProgress, bounds: StepBounds): SignProgress | StepRefusal {
  const asset = readDirectAsset(bounds.from)
  if (asset === undefined || asset.kind === 'bitcoin') return 'not-a-transaction'
  const inToken = asset.kind === 'token' ? asset.token.contract : undefined
  if (before.signs >= bounds.signs) return 'count'
  if (!bounds.contracts.some((named) => sameAddress(named, request.to))) return 'foreign-contract'
  if (request.value > MAX_UNITS) return 'bad-value'
  const moved = before.moved + request.value
  if (inToken === undefined ? moved > bounds.input : request.value !== 0n) return 'value-too-high'
  if (request.value !== 0n && before.signs < bounds.signs - 1) return 'early-value'
  if (request.data.length > MAX_STEP_DATA_BYTES) return 'bad-data'
  const signs = before.signs + 1
  const last = signs === bounds.signs
  let { spender, granted, owed } = before
  if (sameAddress(request.to, PERMIT2)) {
    const grant = inToken === undefined || last ? null : decodePermit2Approve(request.data)
    if (grant === null || inToken === undefined || !sameAddress(grant.token, inToken)) return 'token-call'
    if (grant.amount > bounds.input) return 'approval-too-high'
    const named = spenderOf(grant.spender, bounds)
    if (named === undefined || sameAddress(named, PERMIT2)) return 'approval-spender'
    if (grant.expiration > BigInt(Math.floor(bounds.until / 1000))) return 'approval-until'
    if (granted !== undefined && !sameAddress(granted, named)) return 'approval-spenders'
    // A token spender beside Permit2 could pull the input once more.
    if (spender !== undefined && !sameAddress(spender, PERMIT2)) return 'approval-spenders'
    granted = named
    owed = false
  } else if (isPinnedContract(request.to) || ALLOWANCE_SELECTORS.has(selectorOf(request.data))) {
    if (inToken === undefined || !sameAddress(request.to, inToken)) return 'token-call'
    const approval = decodeApprove(request.data)
    if (approval === null) return 'token-call'
    if (approval.amount > bounds.input) return 'approval-too-high'
    const named = spenderOf(approval.spender, bounds)
    if (named === undefined) return 'approval-spender'
    // One spender for every approval of the token, the last request's included: two spenders could each pull the whole input.
    if (spender !== undefined && !sameAddress(spender, named)) return 'approval-spenders'
    if (granted !== undefined && !sameAddress(named, PERMIT2)) return 'approval-spenders'
    spender = named
    if (sameAddress(named, PERMIT2)) owed = true
  } else if (inToken !== undefined && !last) return 'early-call'
  return last && owed ? 'permit2-alone' : { signs, moved, spender, granted, owed }
}

/**
 * The steps a facilitator answered for a leg paid by calls, held to what the quote fixed: `signs` requests that are transactions, then at
 * most one wait for the facilitator to pay out. A wait anywhere else is refused, because the browser keeps one signed transaction between
 * runs and nothing else. Each request is held by `holdRequest`: the rule for the earlier requests of a token that goes in is *provisional*,
 * a facilitator that needs another earlier call, shown not to move the token, would settle it.
 */
export function readSteps (raw: unknown, bounds: StepBounds): StepsRead {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SIGN_STEPS + 1) return refuse('not-steps')
  const asset = readDirectAsset(bounds.from)
  if (asset === undefined || asset.kind === 'bitcoin') return refuse('not-a-transaction')
  const steps: SignStep[] = []
  let waits = false
  let progress = NO_PROGRESS
  for (const [at, item] of raw.entries()) {
    const step = record(item)
    if (step === undefined) return refuse('not-steps')
    if (step['kind'] === 'wait') {
      if (at !== raw.length - 1 || at === 0) return refuse('wait-position')
      waits = true
      continue
    }
    const request = record(step['request'])
    if (step['kind'] !== 'sign' || request === undefined) return refuse('not-a-transaction')
    // The code of the Account that signs is the code of the coin or token that goes in, and the only one with a decoder the browser ships for this.
    if (step['standard'] !== bounds.from.code || bounds.from.code !== 'ETH_0_1') return refuse('not-a-transaction')
    if (request['chainId'] !== asset.chainId) return refuse('wrong-chain')
    const to = checksumOf(request['to'])
    if (to === undefined || !bounds.contracts.some((named) => sameAddress(named, to))) return refuse('foreign-contract')
    const rawValue = request['value']
    if (typeof rawValue !== 'string' || !DECIMAL.test(rawValue)) return refuse('bad-value')
    const text = request['data']
    if (typeof text !== 'string' || !HEX_DATA.test(text)) return refuse('bad-data')
    const sign: SignStep = { chainId: asset.chainId, to, value: BigInt(rawValue), data: hexToBytes(text.slice(2)) }
    const held = holdRequest(sign, progress, bounds)
    if (typeof held === 'string') return refuse(held)
    progress = held
    steps.push(sign)
  }
  return steps.length === bounds.signs ? { ok: true, steps, waits } : refuse('count')
}

/** The most an address a deposit goes to may be, and the most its memo may be (the data output of a Bitcoin transaction). */
const DEPOSIT_ADDRESS = /^[A-Za-z0-9]{8,128}$/
const PRINTABLE = /^[\x20-\x7e]*$/
const MAX_MEMO = 80

/** Why a deposit leg's steps were refused; each is a fixed word of this file. */
export type DepositRefusal = 'not-deposit' | 'wait-position' | 'deposit-address' | 'deposit-amount' | 'deposit-memo' | 'deposit-rate' | 'deposit-time'

/** What the quote and the answer fixed for a deposit. */
export interface DepositBounds {
  /** Satoshis the leg takes in: the deposit is exactly this. */
  readonly input: bigint
  /** The most bytes of memo the quote stated, or undefined for a quote that stated none: then there is no memo. */
  readonly memoBytes: number | undefined
  /** The least satoshis per virtual byte the quote stated. */
  readonly feeRate: number | undefined
  readonly now: number
}

export type DepositRead = { readonly ok: true, readonly deposit: PreparedDeposit, readonly waits: boolean } | { readonly ok: false, readonly reason: DepositRefusal }

const rateOk = (rate: unknown): rate is number => typeof rate === 'number' && Number.isInteger(rate) && rate >= 1 && rate <= MAX_BTC_FEE_RATE

/**
 * The steps of a leg paid by sending Bitcoin: one deposit of exactly what the leg takes in, then at most one wait. Whether the address is one of
 * the person's network is checked where the transaction is built.
 */
export function readDeposit (raw: unknown, bounds: DepositBounds): DepositRead {
  const no = (reason: DepositRefusal): DepositRead => ({ ok: false, reason })
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 2) return no('not-deposit')
  const step = record(raw[0])
  if (step?.['kind'] !== 'deposit' || step['request'] !== undefined || (step['standard'] !== undefined && step['standard'] !== 'BTC_0_1')) return no(record(raw[0])?.['kind'] === 'wait' ? 'wait-position' : 'not-deposit')
  if (raw.length === 2 && record(raw[1])?.['kind'] !== 'wait') return no('not-deposit')
  const { to, amount, memo, feeRate, sendBy } = step
  if (typeof to !== 'string' || !DEPOSIT_ADDRESS.test(to)) return no('deposit-address')
  if (typeof amount !== 'string' || !DECIMAL.test(amount) || BigInt(amount) !== bounds.input) return no('deposit-amount')
  if (memo !== undefined && (typeof memo !== 'string' || bounds.memoBytes === undefined || memo === '' || !PRINTABLE.test(memo) || memo.length > Math.min(bounds.memoBytes, MAX_MEMO))) return no('deposit-memo')
  if (feeRate !== undefined && !rateOk(feeRate)) return no('deposit-rate')
  if (sendBy !== undefined && !(typeof sendBy === 'number' && Number.isSafeInteger(sendBy) && sendBy > bounds.now)) return no('deposit-time')
  const rate = Math.max(bounds.feeRate ?? 0, (feeRate as number | undefined) ?? 0)
  return {
    ok: true,
    waits: raw.length === 2,
    deposit: { to, ...(memo === undefined ? {} : { memo: memo as string }), ...(rate === 0 ? {} : { feeRate: rate }), ...(sendBy === undefined ? {} : { sendBy: sendBy as number }) }
  }
}
