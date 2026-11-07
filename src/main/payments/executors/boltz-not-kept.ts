// Why a Boltz leg has no swap to act on, told as a code the runner waits or parks by.
import type { BoltzSwapStore } from '../swap-store.js'
import { refuse } from './executor.js'

type Swaps = Pick<BoltzSwapStore, 'find'> & Partial<Pick<BoltzSwapStore, 'blocked'>>

/** Whether the file of swaps reads and holds no swap that locks to `address`: the leg's swap is lost, which is no refusal (a refusal ends the leg) but a wait the runner says so of. */
export const swapNotInFile = (swaps: Swaps, address: string): boolean => swaps.blocked?.() === undefined && swaps.find(address) === undefined

/** Refuses a leg whose swap is not there to act on, with the cause as a code: the file of swaps could not be read or set aside, no swap in it locks to `address`, or the one that does is not consistent. */
export function refuseNotKept (swaps: Swaps, address: string): never {
  if (swaps.blocked?.() !== undefined) return refuse('the file of swaps could not be read or set aside, so this swap cannot be found and nothing is written over the file', 'swaps-file-blocked')
  return swaps.find(address) === undefined ? refuse('the swap for this payment is not kept', 'swap-not-found') : refuse('the swap for this payment is not consistent')
}
