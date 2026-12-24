// The steps of a facilitator's leg as the leg signs them, and what the network may ask for each. The first is signed or refused at the fee of now, since nothing has moved. One after it follows a
// transaction that was sent, so a rise of the fee does not end the leg at once: it is paid within the margin every payment keeps for what is paid after funds moved (`withLaterLegMargin`), and past it the
// step is asked for again `LATER_STEP_TRIES` times.
// A leg with a confirmed most (`ConfirmedLeg.most`) holds every step, the first too, to its share of it, so the steps together stay within it.
import { bytesToHex } from '@noble/hashes/utils.js'
import type { SignStep } from '../../../payments/facilitator-steps.js'
import { withLaterLegMargin } from '../../../payments/fees.js'
import type { Move } from '../../wallet/crypto-money.js'
import { FeeNotCovered, FeeOutOfBounds } from './executor.js'

/** How many times a step after the first is asked for again while its network fee is not one to pay, each wait twice the one before it. */
export const LATER_STEP_TRIES = 5

export interface PlannedStep {
  readonly move: Move
  /** The most the network may ask for the step; absent for the first step of a leg with no confirmed most. */
  readonly most?: bigint
}

/** A step as a move of its coin: at most `cap` gas, the most its quote stated for this signature. */
export const callOf = (step: SignStep, cap: bigint): Move => ({ kind: 'call', to: step.to, data: `0x${bytesToHex(step.data)}`, value: step.value.toString(), gas: cap.toString() })

/** The steps of a leg that costs `reserve` in all when it begins, each at up to its cap of gas; `confirmed` is the most the person confirmed for all of them. */
export function plannedSteps (moves: readonly Move[], caps: readonly bigint[], reserve: bigint, confirmed?: bigint): readonly PlannedStep[] {
  const all = caps.reduce((sum, cap) => sum + cap, 0n)
  return moves.map((move, at) => {
    const share = (amount: bigint): bigint => amount * (caps[at] as bigint) / all
    const margin = at === 0 ? undefined : withLaterLegMargin(share(reserve))
    if (confirmed === undefined) return margin === undefined ? { move } : { move, most: margin }
    const held = share(confirmed)
    return { move, most: margin === undefined || held < margin ? held : margin }
  })
}

/** Whether a step was refused for its network fee, which may be another one in a moment. */
export const isFeeRefusal = (error: unknown): boolean => error instanceof FeeOutOfBounds || (error instanceof FeeNotCovered && error.short === 'fee')
