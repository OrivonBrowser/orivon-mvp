// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'

export type ProblemReason = StopReason | 'slow' | 'unreadable' | 'waiting-swaps-file'

const REASON_WORDS: Readonly<Record<ProblemReason, string>> = {
  rejected: 'you declined a step',
  interrupted: 'it was interrupted before anything was sent',
  'check-failed': 'a check before a step failed, so nothing more was sent',
  'rule-broken': 'a step now breaks a rule you set',
  'pays-less': 'a step would now pay out less than the payment needs',
  'deadline-passed': 'the deadline the site set for this payment passed',
  'delivered-less': 'an earlier step delivered less than the next one needs',
  'quote-unavailable': 'the price of the next step could not be read',
  'network-failed': 'the network did not carry a step',
  'no-executor': 'the service for a step is not available',
  'waiting-signature': 'it is waiting for your signature',
  'waiting-refund': 'your refund is waiting for your signature',
  'waiting-refund-account': 'your refund waits for the Account the swap was made with to be the main Account',
  slow: 'a step is taking longer than expected',
  unreadable: 'a saved payment could not be read',
  'waiting-swaps-file': 'the file of Lightning swaps cannot be read yet, so a swap cannot be followed or refunded'
}

export const reasonWords = (reason: ProblemReason): string => REASON_WORDS[reason]

const MECHANISM_WORDS: Readonly<Record<Leg['mechanism'], string>> = {
  transfer: 'Send',
  swap: 'Swap',
  'atomic-swap': 'Atomic swap',
  bridge: 'Bridge',
  lightning: 'Lightning payment',
  shield: 'Shield',
  unshield: 'Unshield'
}

/** The longest Account name the panel shows. */
const ACCOUNT_SHOWN = 60

const siteWords = (origin: string): string => origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')

const assetWords = (leg: Leg): string => leg.from.asset === leg.to.asset && leg.from.code === leg.to.code ? leg.from.asset : `${leg.from.asset} to ${leg.to.asset}`

const legText = (leg: Leg): string => `${MECHANISM_WORDS[leg.mechanism]} ${assetWords(leg)}`

/** Seconds per block of the chains a lock is counted in; a chain not listed gets no time. */
const BLOCK_SECONDS: Readonly<Record<string, number>> = { BTC_0_1: 600, ETH_0_1: 12 }

function spanWords (seconds: number): string {
  const hours = seconds / 3600
  if (hours >= 48) return `about ${String(Math.round(hours / 24))} days`
  if (hours >= 1) return `about ${String(Math.round(hours))} h`
  return `about ${String(Math.max(1, Math.round(seconds / 60)))} min`
}

function icon (stored: StoredLeg, waiting: boolean): PaymentLegView['icon'] {
  switch (stored.state) {
    case 'quoted': return 'waiting'
    case 'awaiting-signature': return waiting ? 'asking-parked' : 'asking'
    case 'broadcast': return 'sending'
    case 'confirming': return 'confirming'
    case 'done': return 'done'
    case 'failed': return 'failed'
    case 'refund-pending': return 'refund'
    case 'refunded': return 'refunded'
  }
}

/** What the person is waiting for, in the words of the state the current leg is in. */
export function nowWords (stored: StoredLeg, index: number): string {
  switch (stored.state) {
    case 'quoted': return index === 0 ? 'Now: getting ready' : 'Now: waiting for the earlier steps'
    case 'awaiting-signature': return 'Now: waiting for your signature'
    case 'broadcast': return 'Now: sent, waiting for the network to show it'
    case 'confirming': {
      const progress = stored.held?.confirmations
      const chain = stored.held?.network === 'bitcoin' ? 'Bitcoin' : stored.held?.network === 'ethereum' ? 'Ethereum' : undefined
      return progress === undefined || chain === undefined ? 'Now: waiting for the network to confirm it' : `Now: waiting for ${String(progress.have)} of ${String(progress.need)} ${chain} confirmations`
    }
    case 'done': return 'Done'
    case 'failed': return 'It stopped'
    case 'refund-pending': return 'Now: your refund is waiting for your signature'
    case 'refunded': return 'Your funds came back to your wallet'
  }
}

/** What happens if the leg stops, from the lock's own height or length when it has one, else from the kind of leg. */
export function ifItStopsWords (stored: StoredLeg): string {
  const block = stored.held?.refundAfterBlock
  if (block !== undefined) return `If it stops: refund after block ${String(block)}`
  const blocks = stored.leg.inputs.timelockBlocks
  if (blocks !== null && blocks > 0) {
    const seconds = BLOCK_SECONDS[stored.leg.from.code]
    return `If it stops: refund after ${String(blocks)} blocks${seconds === undefined ? '' : ` (${spanWords(blocks * seconds)})`}`
  }
  if (stored.state === 'quoted' || stored.state === 'awaiting-signature') return 'If it stops: nothing has left your wallet for this step'
  return stored.leg.mechanism === 'transfer' ? 'If it stops: the transaction stays on the network and needs nothing from you' : 'If it stops: this step does not complete and your wallet keeps what it was not able to move'
}

/** Whether the leg holds a transaction that may have gone out: a leg given up before its first send holds one that never did. */
const mayHaveSent = (stored: StoredLeg): boolean => stored.held !== undefined && !(stored.held.phase === 'failed' && stored.held.failure === NOT_SENT_FAILURE)

function fundsWords (payment: StoredPayment): string {
  const delivered = payment.legs.some((stored) => stored.state === 'done')
  if (delivered) return 'What the earlier steps delivered is in your own wallet.'
  return payment.legs.some(mayHaveSent) ? 'A transaction was sent: its outcome is in your wallet\'s activity.' : 'Nothing was sent.'
}

/** The Account a refund waits for, named when the swap kept its name; the name is the Account's own text, so it is shown bounded and on one line. */
function refundAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, ACCOUNT_SHOWN)}, the Account`
  return `Now: your refund waits for ${who} this swap was made with. Make it the main Account to sign the refund, then use Ask again.`
}

/** How many saved payments this version could not read the panel names one by one; the others are named as these are dismissed. */
export const MAX_UNREADABLE_SHOWN = 8

export const SWAPS_WAIT_WORDS = 'Now: Orivon cannot read its file of Lightning swaps yet, so it cannot follow or refund this swap. It reads the file again every minute and goes on by itself once it can; if it stays like this, close any program that holds boltz-swaps.json, or mend it.'

const keptSwapsWords = (count: number): string => `Orivon's file of Lightning swaps holds ${String(count)} ${count === 1 ? 'record' : 'records'} this version cannot read, so ${count === 1 ? 'it is' : 'they are'} kept as written and never refunded here.`

export interface ViewContext {
  /** Payments whose leg waits for the person, by the reason it was parked: asked once this launch and answered with no decision. */
  readonly parked: ReadonlyMap<string, StopReason>
  /** The Account a parked refund waits for, by payment id, for a swap that kept its name. */
  readonly accounts?: ReadonlyMap<string, string>
  /** How many saved payments could not be read, which the panel names by `unreadable-<n>`. */
  readonly unreadable: number
  /** Payments whose current leg waits for the file of Lightning swaps to be readable, by payment id. */
  readonly swapsWait?: ReadonlySet<string>
  /** How many records of the file of Lightning swaps are kept unread. */
  readonly keptSwaps?: number
  /** The file of payments in progress is left as it is, being neither readable nor set aside. */
  readonly fileBlocked?: boolean
}

const isActive = (payment: StoredPayment): boolean => payment.legs.some((stored) => !isFinishedState(stored.state)) && !payment.legs.some((stored) => stored.state === 'failed')

function itemOf (payment: StoredPayment, context: ViewContext): PaymentItemView {
  const reason = context.parked.get(payment.id)
  const parked = reason !== undefined
  const waitsOnFile = context.swapsWait?.has(payment.id) === true
  const legs = payment.legs.map((stored) => ({ icon: icon(stored, parked), text: legText(stored.leg) }))
  const title = `${payment.amount} ${payment.unit.symbol} to ${siteWords(payment.payer)}`
  const failedAt = payment.legs.findIndex((stored) => stored.state === 'failed')
  const refundAt = payment.legs.findIndex((stored) => stored.state === 'refund-pending')
  const currentAt = failedAt !== -1 ? failedAt : refundAt !== -1 ? refundAt : payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const at = currentAt === -1 ? payment.legs.length - 1 : currentAt
  const current = payment.legs[at] as StoredLeg
  if (failedAt !== -1) {
    return { id: payment.id, title, status: 'stopped', legs, now: `It stopped: ${reasonWords(current.stop ?? 'check-failed')}.`, ifItStops: fundsWords(payment), actions: ['dismiss'] }
  }
  const finished = currentAt === -1
  const refunded = payment.legs.some((stored) => stored.state === 'refunded')
  return {
    id: payment.id,
    title,
    status: finished ? (refunded ? 'stopped' : 'done') : parked || waitsOnFile ? 'waiting' : 'active',
    legs,
    now: waitsOnFile ? SWAPS_WAIT_WORDS : finished ? nowWords(current, at) : reason === 'waiting-refund-account' ? refundAccountWords(context.accounts?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : parked && refundAt === -1 ? `It is waiting: ${reasonWords(reason)}.` : nowWords(current, at),
    ifItStops: ifItStopsWords(current),
    actions: parked ? ['ask-again'] : finished && refunded ? ['dismiss'] : []
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context))
  const shown = Math.min(context.unreadable, MAX_UNREADABLE_SHOWN)
  const more = context.unreadable > shown ? ` ${String(context.unreadable)} could not be read in all; the rest show as these are dismissed.` : ''
  const unreadable = Array.from({ length: shown }, (_, at): PaymentItemView => ({ id: `unreadable-${String(at)}`, title: 'A saved payment', status: 'stopped', legs: [], now: `Orivon could not read this saved payment, so it did nothing with it.${at === shown - 1 ? more : ''}`, ifItStops: 'Nothing was done with it.', actions: ['dismiss'] }))
  const kept = context.keptSwaps ?? 0
  const notes: PaymentItemView[] = [
    ...(context.fileBlocked === true ? [{ id: 'payments-file', title: 'Saved payments', status: 'stopped' as const, legs: [], now: 'Orivon could not read or set aside its file of payments in progress, so it starts no payment and writes nothing over it. Mend or remove payments/in-progress.json in your profile folder and restart Orivon.', ifItStops: 'Nothing was done with it.', actions: [] }] : []),
    ...(kept === 0 ? [] : [{ id: 'kept-swaps', title: 'Lightning swaps', status: 'stopped' as const, legs: [], now: keptSwapsWords(kept), ifItStops: 'If coins were locked to one of them, a version of Orivon that can read it can refund them.', actions: [] }])
  ]
  return { items: [...items, ...unreadable, ...notes], active: payments.filter((payment) => isActive(payment)).length }
}
