// The steps of a facilitator's leg as the leg signs them, and what the network may ask for each. The first is signed or refused at the fee of now, since nothing has moved. One after it follows a
// transaction that was sent, so a rise of the fee does not end the leg at once: it is paid within the margin every payment keeps for what is paid after funds moved (`withLaterLegMargin`), and past it the
// step is asked for again `LATER_STEP_TRIES` times.
import { bytesToHex } from '@noble/hashes/utils.js'
import type { SignStep } from '../../../payments/facilitator-steps.js'
import { withLaterLegMargin } from '../../../payments/fees.js'
import type { Move } from '../../wallet/crypto-money.js'
import { FeeNotCovered, FeeOutOfBounds } from './executor.js'

/** How many times a step after the first is asked for again while its network fee is not one to pay, each wait twice the one before it. */
export const LATER_STEP_TRIES = 5

export interface PlannedStep {
  readonly move: Move
  /** The most the network may ask for a step after the first; absent for the first. */
  readonly most?: bigint
}

/** A step as a move of its coin: at most `cap` gas, the most its quote stated for this signature. */
export const callOf = (step: SignStep, cap: bigint): Move => ({ kind: 'call', to: step.to, data: `0x${bytesToHex(step.data)}`, value: step.value.toString(), gas: cap.toString() })

/** The steps of a leg that costs `reserve` in all when it begins, each at up to its cap of gas. */
export function plannedSteps (moves: readonly Move[], caps: readonly bigint[], reserve: bigint): readonly PlannedStep[] {
  const all = caps.reduce((sum, cap) => sum + cap, 0n)
  return moves.map((move, at) => at === 0 ? { move } : { move, most: withLaterLegMargin(reserve * (caps[at] as bigint) / all) })
}

/** Whether a step was refused for its network fee, which may be another one in a moment. */
export const isFeeRefusal = (error: unknown): boolean => error instanceof FeeOutOfBounds || (error instanceof FeeNotCovered && error.short === 'fee')
