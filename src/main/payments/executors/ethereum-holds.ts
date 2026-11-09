// The hold an Ethereum leg keeps on its paying address in the nonce ledger from its signature until a block shows it, which every executor of an Ethereum leg
// shares: a direct transfer of Ether or of a token, a swap on Uniswap, a leg of an installed facilitator and a THORChain deposit. The ledger's readers ask for the
// balance and the transaction count at the latest block, which do not count a transaction that is only signed or sent: a payment let in meanwhile would sign
// behind it, at a nonce that is a gap if the earlier one never goes, or spend what the earlier one is still to take and be refused by the node or mined as a revert.
// A transaction a leg sends ahead of its own (an allowance, a call) holds the address the same way from its send, and the chain shows its hold over.

import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import type { Graces, LegState, PendingStep } from './executor.js'
import { LegError, REFUSAL_GRACE_MS, sendRecorded, withinGrace } from './executor.js'
import type { NonceLedger } from './nonce-ledger.js'
import type { EthPort } from './ports.js'

/** What a hold lasts past the grace: the leg ends at the first step after its grace, and the address stays held until that step has had its turn. */
export const HOLD_STEP_MARGIN_MS = 60_000

/** The longest an earlier transaction that is sent and not in a block holds its address by time alone: the chain shows its hold over long before, and a person can let it go. */
export const PENDING_STEP_HOLD_MS = 72 * 3_600_000

/** The ledger's key for the address a leg was signed from. */
export const keyOfLeg = (leg: Pick<LegState, 'chainId' | 'from'>): string => `${String(leg.chainId ?? MAINNET_CHAIN_ID)}:${leg.from.toLowerCase()}`

/**
 * A leg signed and not in a block holds its address for as long as it can still be sent or waited on: a grace and a step's margin past the latest of its validity
 * (`validFor` after signing; a leg with no expiry has none), the last send recorded and the time of this step, so a leg that stays signed or sent because its reads
 * fail keeps the address, and the hold is given again after every step.
 */
export function holdLeg (nonces: NonceLedger, leg: Pick<LegState, 'chainId' | 'from' | 'nonce' | 'signedAt' | 'broadcastAt' | 'txid'>, now: number, validFor = 0): void {
  if (leg.nonce === undefined) return
  // The times of a leg are wall-clock times, kept in the file; the ledger reads its own clock, so the hold is given as how long it lasts from now.
  const lasts = Math.max(leg.signedAt + validFor, leg.broadcastAt ?? 0, now) + REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS - now
  nonces.hold(keyOfLeg(leg), leg.nonce, nonces.now() + lasts, { txid: leg.txid })
}

/**
 * An earlier transaction of a leg, sent and not yet in a block, holds its address from its send until the chain shows the hold over: a block has its nonce, or the
 * network dropped it and no longer knows it a grace after the send (then the nonce goes back when it was the last taken). Nothing steps this hold, so a payment
 * that waits for it asks the chain itself, and it stays after the leg has ended. `sending` stamps the send this process is about to try, which a grace counts from.
 */
export function holdStep (nonces: NonceLedger, eth: Pick<EthPort, 'transactionCount' | 'isKnown'>, graces: Graces, step: PendingStep, sending = false): void {
  const key = keyOfLeg(step)
  if (sending) graces.sends.set(step.txid, graces.monotonic())
  const settled = async (signal: AbortSignal): Promise<boolean> => {
    if (await eth.transactionCount(step.from, signal) > step.nonce) return true
    if (await eth.isKnown(step.txid, signal) || withinGrace(step.sentAt, step.txid, graces)) return false
    nonces.release(key, step.nonce)
    return true
  }
  nonces.hold(key, step.nonce, nonces.now() + PENDING_STEP_HOLD_MS, { txid: step.txid, settled })
}

/** Takes up, at a launch, an earlier transaction the leg's record says was sent and not shown in a block: its nonce is taken back and its address held again. */
export function adoptStep (nonces: NonceLedger, eth: Pick<EthPort, 'transactionCount' | 'isKnown'>, graces: Graces, step: PendingStep): void {
  nonces.take(keyOfLeg(step), step.nonce)
  holdStep(nonces, eth, graces, step)
}

/** A block shows the earlier transaction, or the send was refused: its hold is let go. */
export const unholdStep = (nonces: NonceLedger, step: Pick<PendingStep, 'chainId' | 'from' | 'nonce' | 'txid'>): void => { nonces.unhold(keyOfLeg(step), step.nonce, step.txid) }

/**
 * Holds the address of a leg that is signed or sent and not yet in a block, and lets it go once the leg is in a block or has ended. Called after every step, with the
 * state the step left, at signing, at a restart (`adopt`) and when an `abandon` ends the leg, so every hold is renewed, restored or let go by the phase the leg is in.
 */
export function settleHold (nonces: NonceLedger, state: LegState, now: number, validFor = 0): void {
  if (state.network !== 'ethereum' || state.nonce === undefined) return
  if (state.phase === 'signed' || state.phase === 'broadcast') holdLeg(nonces, state, now, validFor)
  else nonces.unhold(keyOfLeg(state), state.nonce, state.txid)
}

/** Gives the nonces of a leg back to the ledger, the leg's own first so that each is the last one taken when it goes; `also` are nonces of the same leg signed before it. */
export function giveBack (nonces: NonceLedger, state: LegState, also: readonly number[] = []): void {
  const key = keyOfLeg(state)
  if (state.nonce !== undefined) nonces.release(key, state.nonce)
  for (const nonce of also) nonces.release(key, nonce)
}

/**
 * Lets go of a leg the runner ended with no step of its executor's, so the address is not held for a leg that will never be sent: every Ethereum executor that
 * keeps a leg signed and unsent decides here what goes back. A leg signed in this launch that no send was recorded for, in the file or by this process, never
 * reached the network, so its nonces go back as well, or the next payment would sign behind a gap. One signed before this launch, or one that is no longer
 * `signed`, may have been sent by a launch whose stamp was lost with it: it keeps its nonces, and the steps that follow decide.
 */
export function releaseHold (nonces: NonceLedger, state: LegState, graces: Graces, also: readonly number[] = []): void {
  if (state.network !== 'ethereum' || state.nonce === undefined) return
  nonces.unhold(keyOfLeg(state), state.nonce, state.txid)
  if (state.phase === 'signed' && !sendRecorded(state, graces) && state.signedAt >= graces.startedAt) giveBack(nonces, state, also)
}

/**
 * Tells the ledger whether a leg that is sent and not in a block waits behind a nonce no transaction is known at: the chain's count is below the leg's nonce and
 * the ledger tracks no transaction at the nonce it stands at (a hold, or a payment the person let go that is still followed), `also` being nonces of the same leg. The
 * count only moves up, so a leg that stands behind one for long is stuck there. A transaction made outside the ledger at that nonce (a send from outside Orivon, the
 * same Account in another wallet) is not tracked either, and only if it is underpriced is it told as missing: that is the cost of not asking the node for its pool.
 */
export async function watchGap (deps: HeldStep, state: LegState, signal: AbortSignal, also: readonly number[] = []): Promise<void> {
  if (state.phase !== 'broadcast' || state.nonce === undefined) return
  const count = await deps.eth.transactionCount(state.from, signal).catch((): undefined => undefined)
  if (count === undefined) return
  const key = keyOfLeg(state)
  // A site's transaction sent at the nonce the count stands at is tracked by a hold that no payment waits for, so nothing else asks whether the network dropped it: the leg that is
  // stuck behind it does, or the nonce would read as held for as long as that hold lasts.
  if (count < state.nonce) await deps.nonces.askPassive(key, count, signal)
  deps.nonces.behind(key, state.nonce, count < state.nonce && !also.includes(count) && !deps.nonces.heldAt(key, count) ? count : undefined, count >= Math.min(state.nonce, ...also))
}

/** What a step of an Ethereum leg needs of its executor besides the ledger: the clock the legs' times are in, and the chain's count. */
export interface HeldStep {
  readonly nonces: NonceLedger
  readonly now: () => number
  readonly eth: Pick<EthPort, 'transactionCount'>
}

/**
 * One step of an Ethereum leg with the hold settled on what it left. A step that could not read leaves the state as it was, the runner asks again, and the bytes
 * held are the same; a step that refuses ends the leg, and the runner lets the executor go of it (`release`). A leg left sent and not in a block is checked for a gap.
 */
export async function stepHeld (deps: HeldStep, state: LegState, step: () => Promise<LegState>, signal: AbortSignal): Promise<LegState> {
  try {
    const next = await step()
    settleHold(deps.nonces, next, deps.now())
    await watchGap(deps, next, signal)
    return next
  } catch (error) {
    if (error instanceof LegError && error.kind === 'refused') throw error
    settleHold(deps.nonces, state, deps.now())
    return state
  }
}
