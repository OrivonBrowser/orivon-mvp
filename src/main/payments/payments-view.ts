// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { SentStep } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { heldSteps, letGoBehind, siteHoldOf, stuckBehind } from './payment-holds.js'
import type { HoldsRead } from './payment-holds.js'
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
  'address-held': 'another payment from the same address, or a transaction a site sent from it, had not gone through yet, so this step did not begin',
  'given-up': 'you let it go while it waited behind a missing transaction, and the network did not carry it',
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

/** What a leg reads while it waits for an earlier payment from its address to go through: nothing is asked of the person. */
export const ADDRESS_WAIT_NOW = 'Now: waiting for an earlier payment from this address to go through'

const ADDRESS_WAIT_PREFIX = 'Now: waiting for an earlier payment from this address'

/** Whether a line is what a leg reads while it waits for its address, however much of the payment that holds it the line names. */
export const isAddressWait = (now: string | undefined): boolean => now?.startsWith(ADDRESS_WAIT_PREFIX) === true

/** The wait, naming the payment that holds the address when it is known, and saying what to do when that payment is stuck. */
function addressWaitWords (holder: StoredPayment | undefined, holds: HoldsRead | undefined): string {
  if (holder === undefined) return ADDRESS_WAIT_NOW
  const stuck = stuckBehind(holder, holds)
  const named = `${ADDRESS_WAIT_PREFIX}, ${titleOf(holder)}`
  if (stuck === undefined) return `${named}, to go through`
  return `${named}, which is stuck: it cannot go on without a transaction numbered ${String(stuck.missing)} from this address. Dismiss that payment to stop waiting for it`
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

const titleOf = (payment: StoredPayment): string => `${payment.amount} ${payment.unit.symbol} to ${siteWords(payment.payer)}`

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
  if (stored.state === 'quoted' || stored.state === 'awaiting-signature') return stored.sent === undefined ? 'If it stops: nothing has left your wallet for this step' : `If it stops: ${SENT_WORDS[stored.sent]} may have been sent for this step and the step itself was not`
  return stored.leg.mechanism === 'transfer' ? 'If it stops: the transaction stays on the network and needs nothing from you' : 'If it stops: this step does not complete and your wallet keeps what it was not able to move'
}

/** Whether the leg holds a transaction that may have gone out: a leg given up before its first send holds one that never did. */
const mayHaveSent = (stored: StoredLeg): boolean => stored.held !== undefined && !(stored.held.phase === 'failed' && stored.held.failure === NOT_SENT_FAILURE)

const SENT_WORDS: Readonly<Record<SentStep, string>> = { allowance: 'an allowance', step: 'an earlier transaction' }
const capital = (words: string): string => `${words.slice(0, 1).toUpperCase()}${words.slice(1)}`

function fundsWords (payment: StoredPayment): string {
  const delivered = payment.legs.some((stored) => stored.state === 'done')
  const open = payment.legs.filter((stored) => stored.state !== 'done')
  const ahead = open.find((stored) => stored.sent !== undefined)?.sent
  const earlier = 'What the earlier steps delivered is in your own wallet.'
  const outcome = 'its outcome is in your wallet\'s activity.'
  if (open.some(mayHaveSent)) {
    const told = ahead === undefined ? `A transaction was sent: ${outcome}` : `A transaction was sent, and ${SENT_WORDS[ahead]} may have been sent ahead of it: ${outcome}`
    return delivered ? `${earlier} ${told}` : told
  }
  if (ahead === undefined) return delivered ? earlier : 'Nothing was sent.'
  return delivered ? `${earlier} ${capital(SENT_WORDS[ahead])} may have been sent for a later step, and that step itself was not: ${outcome}` : `${capital(SENT_WORDS[ahead])} may have been sent, and the payment itself was not: ${outcome}`
}

/** What a stopped payment says of an earlier transaction that no block may show yet: payments from its address wait for it, and Dismiss stops that. */
const HELD_STEP_WORDS = 'A transaction it sent may not be in a block yet, so a payment from this address waits for it until the chain shows it is. Dismiss stops that wait, and it may still be mined; a payment from this address may then be signed with the same number, and only one of the two is mined.'

const STUCK_WORDS = (missing: number): string => `Now: stuck. It cannot go on without a transaction numbered ${String(missing)} from this address, which Orivon did not send, made outside Orivon or no longer knows of.`
const PAID_TOO = (missing: number): string => `If any payment from this address takes number ${String(missing)}, this one will most likely be paid too, so paying this site again may pay twice.`
const STUCK_STOPS = (missing: number): string => `If you dismiss it: the next payment from this address takes number ${String(missing)}, and Orivon goes on following this one. ${PAID_TOO(missing)}`

/** What a payment that stopped for a transaction a site sent from its address says of it, and of what Let go does. */
const SITE_HOLD_WORDS = 'A transaction a site sent from this address was not in a block yet, so this payment did not begin. Let go stops waiting for it, and a payment from this address may then replace it, so the site\'s transaction may not be paid. Orivon keeps this wait in memory only: when it restarts, the wait ends the same way.'

/** What the first press of Let go shows: the second does it. */
const SITE_SURE_WORDS = 'Press Let go again to stop waiting for the site\'s transaction. A payment from this address may then replace it, and it may not be paid.'

/** What the first press of Dismiss on a payment that holds its address shows: the second press does it. */
const SURE_WORDS = 'Press Dismiss again to stop waiting for it. Orivon will no longer follow it, and it may still be mined later.'
const SURE_STUCK_WORDS = (missing: number): string => `Press Dismiss again to let go of this address. Orivon goes on following this payment. ${PAID_TOO(missing)}`

/** What a payment reads once the person let go of the address it was stuck behind: it is still followed, and still the site's payment. */
const LET_GO_WORDS = 'Now: sent, and still followed. You let it go while it waited behind a missing transaction.'
const LET_GO_STOPS = (missing: number): string => `${PAID_TOO(missing)} To let it through yourself, send a transaction numbered ${String(missing)} from this address in another wallet. If the network drops it instead, it ends as not paid.`

/** The Account a refund waits for, named when the swap kept its name; the name is the Account's own text, so it is shown bounded and on one line. */
function refundAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, ACCOUNT_SHOWN)}, the Account`
  return `Now: your refund waits for ${who} this swap was made with. Make it the main Account to sign the refund, then use Ask again.`
}

export interface ViewContext {
  /** Payments whose leg waits for the person, by the reason it was parked: asked once this launch and answered with no decision. */
  readonly parked: ReadonlyMap<string, StopReason>
  /** Payments whose current leg waits for an earlier payment from its address to go through, with the id of the transaction that holds it when the ledger told. */
  readonly waiting?: ReadonlyMap<string, string | undefined>
  /** What the nonce ledger knows of the transactions that hold an address. */
  readonly holds?: HoldsRead
  /** Payments whose Dismiss was pressed once and waits for the second press. */
  readonly armed?: ReadonlySet<string>
  /** The transaction that held the address of each payment that stopped for it, while main remembers it. */
  readonly heldBy?: ReadonlyMap<string, string>
  /** Payments whose Let go was pressed once and waits for the second press. */
  readonly letGoArmed?: ReadonlySet<string>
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

/** The payment whose transaction `txid` is, among `payments`: the one that holds the address a waiting payment waits for. */
const holderOf = (payments: readonly StoredPayment[], txid: string | undefined): StoredPayment | undefined => txid === undefined ? undefined : payments.find((payment) => payment.legs.some((stored) => stored.held?.txid === txid || stored.pending?.txid === txid))

function itemOf (payment: StoredPayment, context: ViewContext, payments: readonly StoredPayment[]): PaymentItemView {
  const reason = context.parked.get(payment.id)
  const parked = reason !== undefined
  const title = titleOf(payment)
  const failedAt = payment.legs.findIndex((stored) => stored.state === 'failed')
  const refundAt = payment.legs.findIndex((stored) => stored.state === 'refund-pending')
  const currentAt = failedAt !== -1 ? failedAt : refundAt !== -1 ? refundAt : payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const at = currentAt === -1 ? payment.legs.length - 1 : currentAt
  const current = payment.legs[at] as StoredLeg
  const waitsForAddress = context.waiting?.has(payment.id) === true && current.state === 'awaiting-signature'
  const sure = context.armed?.has(payment.id) === true
  // A payment that stopped for its address, or waits for it to be free, while a transaction of a site is what holds it can be let go of the wait.
  const siteHold = siteHoldOf(payments, context.heldBy?.get(payment.id), context.holds)
  const siteLetGo = siteHold !== undefined && (failedAt !== -1 ? current.stop === 'address-held' : reason === 'address-held')
  const siteSure = siteLetGo && context.letGoArmed?.has(payment.id) === true
  // A leg that waits for the network fee asks for no signature of the person's now, and holds nothing on the tab it was paid on: it reads as waiting, as one held for its address does.
  const waitsForFee = reason === 'fee-not-covered' && current.state === 'awaiting-signature'
  const legs = payment.legs.map((stored, index) => ({ icon: (waitsForAddress || waitsForFee) && index === at ? 'waiting' as const : icon(stored, parked), text: legText(stored.leg) }))
  if (failedAt !== -1) {
    const holding = heldSteps(payment, context.holds).length > 0
    return {
      id: payment.id,
      title,
      status: 'stopped',
      legs,
      now: holding && sure ? SURE_WORDS : siteSure ? SITE_SURE_WORDS : `It stopped: ${stopWords(current)}.`,
      ifItStops: [fundsWords(payment), ...holding ? [HELD_STEP_WORDS] : [], ...siteLetGo ? [SITE_HOLD_WORDS] : []].join(' '),
      actions: siteLetGo ? ['dismiss', 'let-go'] : ['dismiss']
    }
  }
  const stuck = stuckBehind(payment, context.holds)
  if (stuck !== undefined) {
    return { id: payment.id, title, status: 'active', legs, now: sure ? SURE_STUCK_WORDS(stuck.missing) : STUCK_WORDS(stuck.missing), ifItStops: STUCK_STOPS(stuck.missing), actions: ['dismiss'] }
  }
  const letGo = letGoBehind(payment, context.holds)
  if (letGo !== undefined) return { id: payment.id, title, status: 'active', legs, now: LET_GO_WORDS, ifItStops: LET_GO_STOPS(letGo), actions: [] }
  const finished = currentAt === -1
  const refunded = payment.legs.some((stored) => stored.state === 'refunded')
  // Not yet signed, parked and past what the site accepts: the runner ends it at its deadline, and until it does it is not offered a second asking.
  const lapsed = parked && !finished && payment.deadlineAt !== undefined && context.now !== undefined && context.now >= payment.deadlineAt && (current.state === 'quoted' || current.state === 'awaiting-signature')
  return {
    id: payment.id,
    title,
    status: finished ? (refunded ? 'stopped' : 'done') : parked ? 'waiting' : 'active',
    legs,
    now: finished ? nowWords(current, at) : lapsed ? DEADLINE_WAIT_NOW : reason === 'waiting-refund-account' ? refundAccountWords(context.accounts?.get(payment.id)) : reason === 'fee-not-covered' ? feeWaitWords(current, context.feeWaits?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : waitsForAddress ? addressWaitWords(holderOf(payments, context.waiting?.get(payment.id)), context.holds) : parked && refundAt === -1 ? (siteSure ? SITE_SURE_WORDS : `It is waiting: ${reasonWords(reason)}.`) : nowWords(current, at),
    ifItStops: reason === 'fee-not-covered' ? fundsWords(payment) : siteLetGo ? `${ifItStopsWords(current)} ${SITE_HOLD_WORDS}` : ifItStopsWords(current),
    actions: lapsed ? [] : parked ? ['ask-again', ...siteLetGo ? ['let-go' as const] : []] : finished && refunded ? ['dismiss'] : []
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context, payments))
  const unreadable = context.unreadable.map((_, at): PaymentItemView => ({ id: `unreadable-${String(at)}`, title: 'A saved payment', status: 'stopped', legs: [], now: 'Orivon could not read this saved payment, so it did nothing with it.', ifItStops: 'Nothing was done with it.', actions: ['dismiss'] }))
  return { items: [...items, ...unreadable], active: payments.filter((payment) => isActive(payment)).length }
}
