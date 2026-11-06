// The hold an Ethereum leg keeps on its paying address in the nonce ledger from its signature until a block shows it, which every executor of an Ethereum leg
// shares: a direct transfer of Ether or of a token, a swap on Uniswap, a leg of an installed facilitator and a THORChain deposit. The ledger's readers ask for the
// balance and the transaction count at the latest block, which do not count a transaction that is only signed or sent: a payment let in meanwhile would sign
// behind it, at a nonce that is a gap if the earlier one never goes, or spend what the earlier one is still to take and be refused by the node or mined as a revert.

import { MAINNET_CHAIN_ID } from '../../../wallet/eth/tokens.js'
import type { Graces, LegState } from './executor.js'
import { LegError, REFUSAL_GRACE_MS, sendRecorded } from './executor.js'
import type { NonceLedger } from './nonce-ledger.js'

/** What a hold lasts past the grace: the leg ends at the first step after its grace, and the address stays held until that step has had its turn. */
export const HOLD_STEP_MARGIN_MS = 60_000

/** The ledger's key for the address a leg was signed from. */
export const keyOfLeg = (leg: Pick<LegState, 'chainId' | 'from'>): string => `${String(leg.chainId ?? MAINNET_CHAIN_ID)}:${leg.from.toLowerCase()}`

/**
 * A leg signed and not in a block holds its address for as long as it can still be sent or waited on: a grace and a step's margin past the latest of its validity
 * (`validFor` after signing; a leg with no expiry has none), the last send recorded and the time of this step, so a leg that stays signed or sent because its reads
 * fail keeps the address, and the hold is given again after every step.
 */
export function holdLeg (nonces: NonceLedger, leg: Pick<LegState, 'chainId' | 'from' | 'nonce' | 'signedAt' | 'broadcastAt'>, now: number, validFor = 0): void {
  if (leg.nonce === undefined) return
  nonces.hold(keyOfLeg(leg), leg.nonce, Math.max(leg.signedAt + validFor, leg.broadcastAt ?? 0, now) + REFUSAL_GRACE_MS + HOLD_STEP_MARGIN_MS)
}

/**
 * Holds the address of a leg that is signed or sent and not yet in a block, and lets it go once the leg is in a block or has ended. Called after every step, with the
 * state the step left, at signing, at a restart (`adopt`) and when an `abandon` ends the leg, so every hold is renewed, restored or let go by the phase the leg is in.
 */
export function settleHold (nonces: NonceLedger, state: LegState, now: number, validFor = 0): void {
  if (state.network !== 'ethereum' || state.nonce === undefined) return
  if (state.phase === 'signed' || state.phase === 'broadcast') holdLeg(nonces, state, now, validFor)
  else nonces.unhold(keyOfLeg(state), state.nonce)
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
  nonces.unhold(keyOfLeg(state), state.nonce)
  if (state.phase === 'signed' && !sendRecorded(state, graces) && state.signedAt >= graces.startedAt) giveBack(nonces, state, also)
}

/**
 * One step of an Ethereum leg with the hold settled on what it left. A step that could not read leaves the state as it was, the runner asks again, and the bytes
 * held are the same; a step that refuses ends the leg, and the runner lets the executor go of it (`release`).
 */
export async function stepHeld (nonces: NonceLedger, now: () => number, state: LegState, step: () => Promise<LegState>): Promise<LegState> {
  try {
    const next = await step()
    settleHold(nonces, next, now())
    return next
  } catch (error) {
    if (error instanceof LegError && error.kind === 'refused') throw error
    settleHold(nonces, state, now())
    return state
  }
}
