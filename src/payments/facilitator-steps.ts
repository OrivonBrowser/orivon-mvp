// What a third-party facilitator may ask the person's Account to sign for one leg, and the bounds each request is held to. The quote
// fixed the contracts a signature may go to and how many signatures there are; the answer after Pay only fills them in. A request is
// a transaction on the chain of the coin or token that goes in, to a contract the quote named, moving at most what the quote took in,
// and an approval on the token that goes in is to a named spender for at most that amount. Anything else, a signature of a message or of
// typed data (a Permit) among them, is refused here and the Account is never asked. Pure.

import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { THORCHAIN_ROUTERS } from '../wallet/eth/decoders/thorchain-router.js'
import { PERMIT2 } from '../wallet/eth/eth-known.js'
import { MULTICALL3 } from '../wallet/eth/eth-token-calls.js'
import { decodeApprove } from '../wallet/eth/thorchain-calls.js'
import { isPinnedContract } from '../wallet/eth/tokens.js'
import { UNISWAP_DEPLOYMENTS } from '../wallet/eth/uniswap-contracts.js'
import { parseAddress, toChecksumAddress } from '../wallet/sign-payloads/eth-address.js'
import { readDirectAsset } from './assets.js'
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
  | 'token-call' | 'approval-too-high' | 'approval-spender' | 'approval-spenders' | 'bad-data'

/** What the quote fixed for the leg. */
export interface StepBounds {
  readonly from: AssetRef
  /** Units of `from` the leg takes in: the most any request may move or approve, all of them together for the coin. */
  readonly input: bigint
  /** The contracts the quote named, EIP-55. */
  readonly contracts: readonly string[]
  /** How many signatures the quote said it needs. */
  readonly signs: number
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

/** The contracts Orivon's own tables and decoders know as someone else's: Permit2, the batcher it reads balances through, the routers and the quoter it pins. */
const READ_AS_OTHERS: readonly string[] = [
  PERMIT2, MULTICALL3,
  ...UNISWAP_DEPLOYMENTS.flatMap((deployment) => [deployment.router, ...deployment.olderRouters, deployment.quoter]),
  ...THORCHAIN_ROUTERS.map((router) => router.contract)
]

/**
 * Whether a quote names, as a contract of its own, one the browser already knows as someone else's: a pinned token (the token that goes in
 * is the exception, because the approval of it is a request to it), Permit2, or a router or batcher its decoders read. A facilitator that
 * names a public contract could have the payments of other people to the payee counted for the person's, and it has no right to one.
 */
export function namesKnownContract (contracts: readonly string[], inToken: string | undefined): boolean {
  return contracts.some((named) => (inToken === undefined || !sameAddress(named, inToken)) && (isPinnedContract(named) || READ_AS_OTHERS.some((known) => sameAddress(known, named))))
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

/** Whether the request is a call on a token the browser pins, on Permit2, or one that hands out a right over a holding: only the one approval of the token that goes in may be. */
function tokenCallRefusal (to: string, data: Uint8Array, bounds: StepBounds, inToken: string | undefined): StepRefusal | undefined {
  if (sameAddress(to, PERMIT2)) return 'token-call'
  if (!isPinnedContract(to) && !ALLOWANCE_SELECTORS.has(selectorOf(data))) return undefined
  if (inToken === undefined || !sameAddress(to, inToken)) return 'token-call'
  const approval = decodeApprove(data)
  if (approval === null) return 'token-call'
  if (approval.amount > bounds.input) return 'approval-too-high'
  const spender = checksumOf(approval.spender)
  return spender === undefined || sameAddress(spender, PERMIT2) || isPinnedContract(spender) || !bounds.contracts.some((named) => sameAddress(named, spender)) ? 'approval-spender' : undefined
}

/**
 * The steps a facilitator answered for a leg, held to what the quote fixed. `signs` requests that are transactions, then at most one
 * wait for the facilitator to pay out; a wait anywhere else is refused, because the browser keeps one signed transaction between runs
 * and nothing else. The coin that goes in is moved by the last request alone, for no more than the leg takes in: an earlier request is sent and
 * waited for on its own, and one whose send is of unknown outcome ends the payment with that coin moved. A token that goes in is moved by the
 * contracts that were named, never by value, and by the last request alone as well: every earlier request is an approval of that token, for no more than
 * the leg takes in, because any other call on a named contract could pull the token with an allowance already held, and the payment could then end with
 * the token in the facilitator's hands. Every approval of the token, the last request's included, names the same spender (a reset to zero and a second
 * approval for the same one pass), so that no two spenders can each pull the whole input. The rule for the earlier requests is *provisional*: a facilitator
 * that needs another earlier call, shown not to move the token, would settle it.
 */
export function readSteps (raw: unknown, bounds: StepBounds): StepsRead {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_SIGN_STEPS + 1) return refuse('not-steps')
  const asset = readDirectAsset(bounds.from)
  if (asset === undefined || asset.kind === 'bitcoin') return refuse('not-a-transaction')
  const inToken = asset.kind === 'token' ? asset.token.contract : undefined
  const steps: SignStep[] = []
  let waits = false
  let moved = 0n
  let signs = 0
  let spender: string | undefined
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
    const value = BigInt(rawValue)
    if (value > MAX_UNITS) return refuse('bad-value')
    moved += value
    if (inToken === undefined ? moved > bounds.input : value !== 0n) return refuse('value-too-high')
    if (value !== 0n && signs < bounds.signs - 1) return refuse('early-value')
    signs += 1
    const text = request['data']
    if (typeof text !== 'string' || !HEX_DATA.test(text) || (text.length - 2) / 2 > MAX_STEP_DATA_BYTES) return refuse('bad-data')
    const data = hexToBytes(text.slice(2))
    const token = tokenCallRefusal(to, data, bounds, inToken)
    if (token !== undefined) return refuse(token)
    if (inToken !== undefined) {
      const approval = sameAddress(to, inToken) ? decodeApprove(data) : null
      if (approval === null) {
        if (signs < bounds.signs) return refuse('early-call')
      } else {
        // One spender for every approval of the token, the last request's included: two spenders could each pull the whole input.
        if (spender !== undefined && !sameAddress(spender, approval.spender)) return refuse('approval-spenders')
        spender = approval.spender
      }
    }
    steps.push({ chainId: asset.chainId, to, value, data })
  }
  return steps.length === bounds.signs ? { ok: true, steps, waits } : refuse('count')
}
