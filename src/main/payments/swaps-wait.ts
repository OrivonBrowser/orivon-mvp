// Which payments wait on the file of Lightning swaps: a Boltz leg that is sent or due a refund can be neither followed nor refunded without its record in the file.
import { BOLTZ_FACILITATOR_ID } from '../../payments/facilitators/boltz.js'
import type { StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import type { SwapsFile } from './runner-types.js'

/** The payments whose current leg needs its record in the file of swaps while the file cannot be read now. */
export function waitingOnSwaps (payments: readonly StoredPayment[], swapsFile: SwapsFile | undefined): Set<string> {
  const waiting = new Set<string>()
  if (swapsFile?.blocked() === undefined) return waiting
  for (const payment of payments) {
    const current = payment.legs.find((leg) => !isFinishedState(leg.state))
    if (current?.leg.facilitator === BOLTZ_FACILITATOR_ID && (current.state === 'broadcast' || current.state === 'confirming' || current.state === 'refund-pending')) waiting.add(payment.id)
  }
  return waiting
}
