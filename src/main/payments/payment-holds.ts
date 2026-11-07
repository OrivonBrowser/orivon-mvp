// Which transactions of a payment still hold the paying address, as the nonce ledger knows them: what the panel words and what a Dismiss may let go. Pure.
import { ALLOWANCE_SENT_SUFFIX } from './executors/executor.js'
import type { PendingStep } from './executors/executor.js'
import type { HoldNote } from './executors/nonce-ledger.js'
import { isThorchainState } from './executors/thorchain-state.js'
import type { StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'

/** The part of the ledger the panel and the runner read. */
export interface HoldsRead {
  readonly holdOn: (txid: string) => HoldNote | undefined
}

/** What the ledger knows of the transaction of the leg an active payment is at, and the leg's place. Undefined for a payment that has failed or has not signed. */
function currentNote (payment: StoredPayment, holds: HoldsRead | undefined): { readonly at: number, readonly txid: string, readonly note: HoldNote | undefined } | undefined {
  if (holds === undefined || payment.legs.some((stored) => stored.state === 'failed')) return undefined
  const at = payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const txid = payment.legs[at]?.held?.txid
  return txid === undefined ? undefined : { at, txid, note: holds.holdOn(txid) }
}

/**
 * The nonce an active payment's sent leg has waited behind for long, with no transaction known at it, and the leg's transaction: the payment is stuck there and only
 * the person can let go of the address. Undefined for a payment that is not stuck.
 */
export function stuckBehind (payment: StoredPayment, holds: HoldsRead | undefined): { readonly at: number, readonly missing: number, readonly txid: string } | undefined {
  const current = currentNote(payment, holds)
  const missing = current?.note?.missing
  return current === undefined || missing === undefined ? undefined : { at: current.at, missing, txid: current.txid }
}

/** What the ledger knows of an active payment's sent leg after the person let go of its address, while the payment is still followed. Undefined for a payment that was not let go. */
export function letGoOf (payment: StoredPayment, holds: HoldsRead | undefined): (HoldNote & { readonly letGo: number }) | undefined {
  const note = currentNote(payment, holds)?.note
  return note?.letGo === undefined ? undefined : { ...note, letGo: note.letGo }
}

/** The nonce an active payment's sent leg waits behind after the person let go of its address. Undefined for a payment that was not let go. */
export const letGoBehind = (payment: StoredPayment, holds: HoldsRead | undefined): number | undefined => letGoOf(payment, holds)?.letGo

/**
 * The earlier transaction of a leg that no block may show yet: the one the runner kept on the record (`pending`), or the allowance of a THORChain deposit that ended
 * with the deposit unsent and the allowance in the network's hands, which the ended leg's own state names.
 */
export function earlierStep (stored: StoredLeg): PendingStep | undefined {
  if (stored.pending !== undefined) return stored.pending
  const { held } = stored
  if (held === undefined || held.phase !== 'failed' || held.chainId === undefined || !isThorchainState(held) || held.failure?.endsWith(ALLOWANCE_SENT_SUFFIX) !== true) return undefined
  const approval = held.swap.approval
  return approval === undefined ? undefined : { chainId: held.chainId, from: held.from, nonce: approval.nonce, txid: approval.txid, sentAt: held.broadcastAt ?? held.signedAt }
}

/** The earlier transactions of the legs of a payment that ended which no block has shown and which still hold their address: one the person let go holds nothing. */
export function heldSteps (payment: StoredPayment, holds: HoldsRead | undefined): readonly PendingStep[] {
  if (holds === undefined) return []
  return payment.legs.flatMap((stored) => {
    const step = earlierStep(stored)
    const note = step === undefined ? undefined : holds.holdOn(step.txid)
    return step !== undefined && note !== undefined && note.letGo === undefined ? [step] : []
  })
}

/**
 * The transaction a site sent from the address that `holder` names, while the ledger still holds it: a payment that stopped because its address was held (`address-held`)
 * remembers what held it, and a hold that no payment of the file owns is a site's. Undefined once the hold is over, when a payment's own transaction holds the address, or when the
 * hold only tracks a sent transaction: no payment waits for it then, and letting go of it would hand its nonce to the payments over a transaction that is in a pool. Nor is it
 * offered for a transaction its signer has not sent yet (a member of a series): the browser will still send it, and the payment would sign over it.
 */
export function siteHoldOf (payments: readonly StoredPayment[], holder: string | undefined, holds: HoldsRead | undefined): string | undefined {
  const note = holder === undefined ? undefined : holds?.holdOn(holder)
  if (holder === undefined || note === undefined || note.passive === true || note.unsent === true) return undefined
  const owned = payments.some((payment) => payment.legs.some((stored) => stored.held?.txid === holder || stored.pending?.txid === holder))
  return owned ? undefined : holder
}
