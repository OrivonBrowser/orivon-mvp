// The least gas limit a call succeeds at, found from the gas one run of it used and tries of it at chosen limits. A light client answers `eth_estimateGas` with the first, which a call
// into another contract needs more than: it passes on 63/64 of what is left. DESIGN.md says why the search is geth's.

import { ResolutionError } from '../../../protocols/resolution/records.js'
import { causes } from '../../../protocols/resolution/eth-call.js'
import { revertData } from './lookup-following.js'

/** Gas a transaction costs before it runs anything (`params.TxGas`). */
const TX_GAS = 21_000n
/** Free gas a call is given at its start (`params.CallStipend`). */
const CALL_STIPEND = 2_300n
/** The most gas one transaction may be given from Osaka, EIP-7825 (`params.MaxTxGas`), and so the most a search tries. */
export const MAX_TX_GAS = 16_777_216n
/** How far above the least limit an answer may be: geth's `estimateGasErrorRatio` (`internal/ethapi/api.go`), 1.5 percent, here in parts per thousand. */
const ERROR_PER_THOUSAND = 15n
/** The most tries of one estimate, the first included. A call that needs far more than it used takes about ten; the common one takes one to five. */
export const MAX_TRIES = 16

export interface LeastGasRequest {
  /** The gas one run with no limit used: the light client's own estimate. */
  readonly used: bigint
  /** The gas the page named; it is the most the call may be given. */
  readonly named?: bigint
  /** Runs the call at `gas` and settles when it succeeds, rejects with the call's own failure when it fails, with any other error when it could not be run. */
  readonly tryAt: (gas: bigint) => Promise<void>
  /** Whether another try may start, which a caller ends by time. */
  readonly mayTry: () => boolean
}

export type LeastGas =
  /** `gas` succeeds; `closed` says it is within the error ratio of the least limit, and not only the smallest that was tried before the search ended. */
  | { readonly kind: 'found', readonly gas: bigint, readonly tries: number, readonly closed: boolean }
  /** The call fails at the most gas it may be given, with `error`. */
  | { readonly kind: 'fails', readonly error: unknown, readonly tries: number }
  /** No limit was shown to succeed, because a try could not be run or the search had no room left: `gas` is `used`. */
  | { readonly kind: 'unproven', readonly gas: bigint, readonly tries: number, readonly why: unknown }

/** What a run that did not succeed says when it failed inside the call, as the light client says it: a revert's code or its own words, which a halt for lack of gas shares. */
const REVERT_WORDS = /^(?:Error: )?execution reverted/i
/** A limit below what a transaction costs before it runs anything, which the light client's EVM refuses as it would run it (its own words) and a node refuses as `intrinsic gas too low`: more gas cures it. */
const BELOW_INTRINSIC = /(?:call gas cost|gas floor) \(\d+\) exceeds the gas limit|intrinsic gas too low/i

/** Whether `error` is the call itself failing, at the gas it was given, and not the means of running it. */
export function failedInTheCall (error: unknown): boolean {
  const chain = causes(error)
  if (chain.some((link) => link instanceof ResolutionError)) return false
  return revertData(error) !== undefined || chain.some((link) => (link as { code?: unknown } | null)?.code === 3 || (link instanceof Error && (REVERT_WORDS.test(link.message) || BELOW_INTRINSIC.test(link.message))))
}

/**
 * The least gas limit that lets the call succeed, to within the error ratio, by the search of geth's `eth/gasestimator`. It differs where the light client's run stands in for geth's first one:
 * that run says how much gas the call used, not whether it succeeds, so the gas it used and the optimistic limit are tried before the cap is, and a call that fails at the cap is told apart then.
 */
export async function leastGas (request: LeastGasRequest): Promise<LeastGas> {
  const { used, tryAt, mayTry } = request
  const cap = request.named !== undefined && request.named >= TX_GAS && request.named < MAX_TX_GAS ? request.named : MAX_TX_GAS
  if (used > cap) return { kind: 'unproven', gas: used, tries: 0, why: new Error('the gas a run used is more than a transaction may be given') }
  let tries = 0
  let hi: bigint | undefined
  let lo = used > 0n ? used - 1n : 0n
  let failure: unknown
  /** Whether the call succeeds at `gas`; a failure that is not the call's ends the search. */
  const succeedsAt = async (gas: bigint): Promise<boolean> => {
    if (tries >= MAX_TRIES || !mayTry()) throw new Error('the search had no tries or time left')
    tries += 1
    try {
      await tryAt(gas)
      return true
    } catch (error) {
      if (failedInTheCall(error)) {
        failure = error
        return false
      }
      throw error
    }
  }
  try {
    // A call that hands no gas on runs at the gas a run used, a plain transfer among them (geth runs it once at its own cost): it is answered with that, exactly, in one try.
    if (await succeedsAt(used)) return { kind: 'found', gas: used, tries, closed: true }
    if (used === cap) return { kind: 'fails', error: failure, tries }
    lo = used
    const optimistic = (used + CALL_STIPEND) * 64n / 63n
    if (optimistic < cap) {
      if (await succeedsAt(optimistic)) hi = optimistic
      else lo = optimistic
    }
    if (hi === undefined) {
      if (!(await succeedsAt(cap))) return { kind: 'fails', error: failure, tries }
      hi = cap
    }
    while (lo + 1n < hi && (hi - lo) * 1000n >= hi * ERROR_PER_THOUSAND) {
      // Most calls need little more than they used and few need the block's gas, so the search leans to the low side.
      let mid: bigint = lo + (hi - lo) / 2n
      if (mid > lo * 2n) mid = lo * 2n
      if (mid <= lo) mid = lo + 1n
      if (await succeedsAt(mid)) hi = mid
      else lo = mid
    }
    return { kind: 'found', gas: hi, tries, closed: true }
  } catch (why) {
    return hi === undefined ? { kind: 'unproven', gas: used, tries, why } : { kind: 'found', gas: hi, tries, closed: false }
  }
}
