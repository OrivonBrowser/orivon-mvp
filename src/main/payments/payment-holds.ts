// Which transactions of a payment still hold the paying address, as the nonce ledger knows them: what the panel words and what a Dismiss may let go. Pure.
import type { HoldNote } from './executors/nonce-ledger.js'
import type { StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'

/** The part of the ledger the panel and the runner read. */
export interface HoldsRead {
  readonly holdOn: (txid: string) => HoldNote | undefined
}

/**
 * The nonce an active payment's sent leg has waited behind for long, with no transaction known at it, and the leg's transaction: the payment is stuck there and only
 * the person can end it. Undefined for a payment that is not stuck.
 */
export function stuckBehind (payment: StoredPayment, holds: HoldsRead | undefined): { readonly at: number, readonly missing: number, readonly txid: string } | undefined {
  if (holds === undefined || payment.legs.some((stored) => stored.state === 'failed')) return undefined
  const at = payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const txid = payment.legs[at]?.held?.txid
  const missing = txid === undefined ? undefined : holds.holdOn(txid)?.missing
  return txid === undefined || missing === undefined ? undefined : { at, missing, txid }
}

/** The earlier transactions of the legs of a payment that ended which no block has shown and which still hold their address. */
export function heldSteps (payment: StoredPayment, holds: HoldsRead | undefined): readonly string[] {
  if (holds === undefined) return []
  return payment.legs.flatMap((stored) => stored.pending !== undefined && holds.holdOn(stored.pending.txid) !== undefined ? [stored.pending.txid] : [])
}

/**
 * The transaction a site sent from the address that `holder` names, while the ledger still holds it: a payment that stopped because its address was held (`address-held`)
 * remembers what held it, and a hold that no payment of the file owns is a site's. Undefined once the hold is over, or when a payment's own transaction holds the address.
 */
export function siteHoldOf (payments: readonly StoredPayment[], holder: string | undefined, holds: HoldsRead | undefined): string | undefined {
  if (holder === undefined || holds?.holdOn(holder) === undefined) return undefined
  const owned = payments.some((payment) => payment.legs.some((stored) => stored.held?.txid === holder || stored.pending?.txid === holder))
  return owned ? undefined : holder
}
