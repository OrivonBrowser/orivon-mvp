// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { SentStep } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { assetWords as networkAssetWords } from './payment-routes.js'

export type ProblemReason = StopReason | 'slow' | 'unreadable'

const REASON_WORDS: Readonly<Record<ProblemReason, string>> = {
  rejected: 'you declined a step',
  interrupted: 'it was interrupted before the payment itself was sent',
  'check-failed': 'a check before a step failed, so nothing more was sent',
  'fee-not-covered': 'the paying address did not hold enough for a step and its network fee, so nothing more was sent',
  'rule-broken': 'a step now breaks a rule you set',
  'pays-less': 'a step would now pay out less than the payment needs',
  'deadline-passed': 'the deadline the site set for this payment passed',
  'wait-lapsed': 'the deadline the site set for this payment passed',
  'delivered-less': 'an earlier step delivered less than the next one needs',
  'quote-unavailable': 'the price of the next step could not be read',
  'network-failed': 'the network did not carry a step',
  'no-executor': 'the service for a step is not available',
  'waiting-signature': 'it is waiting for your signature',
  'waiting-refund': 'your refund is waiting for your signature',
  'waiting-refund-account': 'your refund waits for the Account the swap was made with to be the main Account',
  'address-held': 'another payment from the same address was not sent yet, so this one did not begin',
  slow: 'a step is taking longer than expected',
  unreadable: 'a saved payment could not be read'
}

export const reasonWords = (reason: ProblemReason): string => REASON_WORDS[reason]

/** The coin the network fee of a leg is paid in, by the chain the leg leaves from. */
export function feeAssetWords (leg: Leg): string {
  if (leg.from.code === 'BTC_0_1') return 'Bitcoin'
  const [, network] = leg.from.asset.split('@')
  return network === undefined ? 'Ether' : `Ether on ${network.charAt(0).toUpperCase()}${network.slice(1)}`
}

/** The words of why a stored leg stopped, naming the coin its network fee is paid in where that is the reason. */
export const stopWords = (stored: StoredLeg): string => {
  const reason = stored.stop ?? 'check-failed'
  return reason === 'fee-not-covered' ? `the paying address did not hold enough for a step and its network fee, which is paid in ${feeAssetWords(stored.leg)}, so nothing more was sent` : reasonWords(reason)
}

/** Why a step after the first waits at its turn: the paying address lacks the coin of the network fee (`short`) or the asset the step pays (`input-short`), or the fee could not be read or is above what Orivon pays. */
export type FeeWait = 'short' | 'input-short' | 'unreadable' | 'too-high'

/** What a payment reads while a step waits at its turn for the network fee: what is the matter, in the coin or asset it concerns, and what the person can do. */
const feeWaitWords = (stored: StoredLeg, wait: FeeWait | undefined): string => {
  const coin = feeAssetWords(stored.leg)
  switch (wait) {
    case 'input-short': {
      const asset = networkAssetWords(stored.leg.from)
      return `Now: a step is waiting because the paying address does not hold enough ${asset} for it. Add some ${asset}, then use Ask again.`
    }
    case 'unreadable': return `Now: a step is waiting because its network fee, which is paid in ${coin}, could not be read. Use Ask again to try again.`
    case 'too-high': return `Now: a step is waiting because the network asks a fee, paid in ${coin}, above what Orivon pays. Wait for the fee to fall, then use Ask again.`
    case 'short': case undefined: return `Now: a step is waiting because the paying address does not hold enough for its network fee, which is paid in ${coin}. Add some ${coin}, or wait for the fee to fall, then use Ask again.`
  }
}

/** What a payment that waited for the person reads once the site stopped accepting it: it ends by itself, and nothing is asked. */
export const DEADLINE_WAIT_NOW = 'Now: the deadline the site set for this payment has passed, so it will not go on'

/** What a leg reads while it waits for an earlier payment from its address to be sent: nothing is asked of the person. */
export const ADDRESS_WAIT_NOW = 'Now: waiting for an earlier payment from this address to be sent'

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
  if (stored.state === 'quoted' || stored.state === 'awaiting-signature') return stored.sent === undefined ? 'If it stops: nothing has left your wallet for this step' : `If it stops: ${SENT_WORDS[stored.sent]} was sent for this step and the step itself was not`
  return stored.leg.mechanism === 'transfer' ? 'If it stops: the transaction stays on the network and needs nothing from you' : 'If it stops: this step does not complete and your wallet keeps what it was not able to move'
}

/** Whether the leg holds a transaction that may have gone out: a leg given up before its first send holds one that never did. */
const mayHaveSent = (stored: StoredLeg): boolean => stored.held !== undefined && !(stored.held.phase === 'failed' && stored.held.failure === NOT_SENT_FAILURE)

const SENT_WORDS: Readonly<Record<SentStep, string>> = { allowance: 'an allowance', step: 'an earlier transaction' }
const capital = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`

function fundsWords (payment: StoredPayment): string {
  const delivered = payment.legs.some((stored) => stored.state === 'done')
  if (delivered) return 'What the earlier steps delivered is in your own wallet.'
  const ahead = payment.legs.find((stored) => stored.sent !== undefined)?.sent
  if (payment.legs.some(mayHaveSent)) return ahead === undefined ? 'A transaction was sent: its outcome is in your wallet\'s activity.' : `A transaction was sent, with ${SENT_WORDS[ahead]} ahead of it: its outcome is in your wallet's activity.`
  return ahead === undefined ? 'Nothing was sent.' : `${capital(SENT_WORDS[ahead])} was sent, and the payment itself was not: its outcome is in your wallet's activity.`
}

/** The Account a refund waits for, named when the swap kept its name; the name is the Account's own text, so it is shown bounded and on one line. */
function refundAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, ACCOUNT_SHOWN)}, the Account`
  return `Now: your refund waits for ${who} this swap was made with. Make it the main Account to sign the refund, then use Ask again.`
}

export interface ViewContext {
  /** Payments whose leg waits for the person, by the reason it was parked: asked once this launch and answered with no decision. */
  readonly parked: ReadonlyMap<string, StopReason>
  /** Payments whose current leg waits for an earlier payment from its address to be sent. */
  readonly waiting?: ReadonlySet<string>
  /** The Account a parked refund waits for, by payment id, for a swap that kept its name. */
  readonly accounts?: ReadonlyMap<string, string>
  /** Records that could not be read, by the id the panel names them with. */
  readonly unreadable: readonly string[]
  /** Why a payment parked for its network fee waits, by payment id. */
  readonly feeWaits?: ReadonlyMap<string, FeeWait>
  /** The time now: a payment that waits for the person past its deadline is told as ended, not offered Ask again. */
  readonly now?: number
}

const isActive = (payment: StoredPayment): boolean => payment.legs.some((stored) => !isFinishedState(stored.state)) && !payment.legs.some((stored) => stored.state === 'failed')

function itemOf (payment: StoredPayment, context: ViewContext): PaymentItemView {
  const reason = context.parked.get(payment.id)
  const parked = reason !== undefined
  const title = `${payment.amount} ${payment.unit.symbol} to ${siteWords(payment.payer)}`
  const failedAt = payment.legs.findIndex((stored) => stored.state === 'failed')
  const refundAt = payment.legs.findIndex((stored) => stored.state === 'refund-pending')
  const currentAt = failedAt !== -1 ? failedAt : refundAt !== -1 ? refundAt : payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const at = currentAt === -1 ? payment.legs.length - 1 : currentAt
  const current = payment.legs[at] as StoredLeg
  const waitsForAddress = context.waiting?.has(payment.id) === true && current.state === 'awaiting-signature'
  // A leg that waits for the network fee asks for no signature of the person's now, and holds nothing on the tab it was paid on: it reads as waiting, as one held for its address does.
  const waitsForFee = reason === 'fee-not-covered' && current.state === 'awaiting-signature'
  const legs = payment.legs.map((stored, index) => ({ icon: (waitsForAddress || waitsForFee) && index === at ? 'waiting' as const : icon(stored, parked), text: legText(stored.leg) }))
  if (failedAt !== -1) {
    return { id: payment.id, title, status: 'stopped', legs, now: `It stopped: ${stopWords(current)}.`, ifItStops: fundsWords(payment), actions: ['dismiss'] }
  }
  const finished = currentAt === -1
  const refunded = payment.legs.some((stored) => stored.state === 'refunded')
  // Not yet signed, parked and past what the site accepts: the runner ends it at its deadline, and until it does it is not offered a second asking.
  const lapsed = parked && !finished && payment.deadlineAt !== undefined && context.now !== undefined && context.now >= payment.deadlineAt && (current.state === 'quoted' || current.state === 'awaiting-signature')
  return {
    id: payment.id,
    title,
    status: finished ? (refunded ? 'stopped' : 'done') : parked ? 'waiting' : 'active',
    legs,
    now: finished ? nowWords(current, at) : lapsed ? DEADLINE_WAIT_NOW : reason === 'waiting-refund-account' ? refundAccountWords(context.accounts?.get(payment.id)) : reason === 'fee-not-covered' ? feeWaitWords(current, context.feeWaits?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : waitsForAddress ? ADDRESS_WAIT_NOW : parked && refundAt === -1 ? `It is waiting: ${reasonWords(reason)}.` : nowWords(current, at),
    ifItStops: reason === 'fee-not-covered' ? fundsWords(payment) : ifItStopsWords(current),
    actions: lapsed ? [] : parked ? ['ask-again'] : finished && refunded ? ['dismiss'] : []
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context))
  const unreadable = context.unreadable.map((_, at): PaymentItemView => ({ id: `unreadable-${String(at)}`, title: 'A saved payment', status: 'stopped', legs: [], now: 'Orivon could not read this saved payment, so it did nothing with it.', ifItStops: 'Nothing was done with it.', actions: ['dismiss'] }))
  return { items: [...items, ...unreadable], active: payments.filter((payment) => isActive(payment)).length }
}
