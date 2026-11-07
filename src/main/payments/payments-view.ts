// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { Ending, SentStep } from './executors/executor.js'
import type { HoldNote } from './executors/nonce-ledger.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { heldSteps, letGoOf, siteHoldOf, stuckBehind } from './payment-holds.js'
import type { HoldsRead } from './payment-holds.js'
import { assetWords as networkAssetWords } from './payment-routes.js'

export type ProblemReason = StopReason | 'slow' | 'unreadable' | 'may-arrive' | 'paid-late' | 'watched-swap' | 'superseded' | 'lockup-refunded' | 'lockup-spent-elsewhere' | 'watch-ended' | 'swap-settled'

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
  'send-arrived': 'an earlier payment from the same address has since been shown by the network, so this one was not made',
  'send-unresolved': 'an earlier payment from the same address was sent and the network has not shown what became of it, and this one could not be made so that only one of the two can be mined, so it was not made. Dismiss the earlier payment to pay again, knowing that both could then be mined',
  unreadable: 'a saved payment could not be read',
  'may-arrive': 'the network has not shown a Bitcoin transaction that was sent, and it may still arrive',
  'paid-late': 'a Bitcoin payment that the site was told had failed was shown by the network afterwards, and it is this payment',
  'watched-swap': 'the coins sent to a swap were not on the chain, and Orivon keeps watching it to take them back if they appear',
  superseded: 'a coin a Bitcoin transaction spends was spent by another payment of yours that a block holds, so it can no longer be mined',
  'lockup-refunded': 'a refund signed with your key took the coins sent to a swap back to your wallet',
  'lockup-spent-elsewhere': 'the coins sent to a swap were spent by a transaction that is neither the service\'s claim nor your refund',
  'watch-ended': 'the record of a swap is gone or does not match, so Orivon can no longer take its coins back',
  'swap-settled': 'a swap is settled in Orivon\'s records, so Orivon no longer reads the chain for its coins'
}

/** The reason a leg that ended as one of the kept or watched ends is listed under as a problem. */
export const PROBLEM_OF_ENDING: Readonly<Record<Ending, ProblemReason>> = {
  superseded: 'superseded',
  'may-arrive': 'may-arrive',
  'watched-lockup': 'watched-swap',
  'lockup-refunded': 'lockup-refunded',
  'lockup-spent-elsewhere': 'lockup-spent-elsewhere',
  'watch-ended': 'watch-ended',
  'swap-settled': 'swap-settled'
}

export const reasonWords = (reason: ProblemReason): string => REASON_WORDS[reason]

/** Whether the leg is a Bitcoin send that a node showed after it was given up and the site was told the payment failed: it is going on, or done. */
export const isLate = (stored: StoredLeg): boolean => stored.held?.arrivedLate === true && stored.state !== 'failed'

/** Whether the leg is such a send that has been paid: only its record tells the person, since the site was already told. */
export const isLatePaid = (stored: StoredLeg): boolean => isLate(stored) && stored.state === 'done'

/** Whether the leg is a Bitcoin send that was tried and that no node shows yet: its coins are held against a new payment, and the person may let it go. */
export const isTriedSend = (stored: StoredLeg): boolean => stored.state === 'broadcast' && stored.held?.network === 'bitcoin' && (stored.held.phase === 'signed' || stored.held.phase === 'broadcast') && (stored.held.broadcastAt !== undefined || stored.held.intentAt !== undefined)

/** What dismissing a send that may still arrive risks: the person is asked to press Dismiss twice, and is told this between the presses. */
export const SEND_DISMISS_RISK = 'If it still arrives, you will have paid twice: dismissing this lets a new payment from this address spend other coins.'

/** What dismissing a Boltz lockup risks: the same, and the swap is no longer watched, so coins that appear at it later are not taken back. */
export const LOCKUP_DISMISS_RISK = 'If it still arrives, you will have paid twice, and Orivon will not take its coins back: dismissing this ends the watch of the swap.'

/** What dismissing a swap that is watched risks: coins that appear at it later are not taken back. */
export const WATCH_DISMISS_RISK = 'Dismissing this ends the watch: if the coins of the swap appear later, they are not taken back.'

const dismissRiskOf = (stored: StoredLeg): string => stored.leg.mechanism === 'lightning' ? LOCKUP_DISMISS_RISK : SEND_DISMISS_RISK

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
const LET_GO_STOPS = (note: HoldNote & { readonly letGo: number }): string => note.taken === true
  ? 'It goes on when the transactions before it from this address are mined, and it will then most likely be paid too, so paying this site again may pay twice. If the network drops it instead, it ends as not paid.'
  : `${PAID_TOO(note.letGo)} To let it through yourself, send a transaction numbered ${String(note.letGo)} from this address in another wallet. If the network drops it instead, it ends as not paid.`

/** The Account a refund waits for, named when the swap kept its name; the name is the Account's own text, so it is shown bounded and on one line. */
function refundAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, ACCOUNT_SHOWN)}, the Account`
  return `Now: your refund waits for ${who} this swap was made with. Make it the main Account to sign the refund, then use Ask again.`
}

/** A transaction id or an address as the panel shows it: its start and its end, which is enough to find it and short enough for the panel. */
const shortened = (value: string): string => value.length <= 24 ? value : `${value.slice(0, 12)}...${value.slice(-8)}`

/**
 * What the panel says of a leg that failed as one of the ends that are kept or watched: a Bitcoin send the network did not show, which may still be mined, or a lockup whose swap is
 * watched, and how each of those ended. Each names what it keeps, says what happens if the coins show up, and says what dismissing does; an end that is over says only that.
 */
function keptWords (stored: StoredLeg): { readonly now: string, readonly ifItStops: string, readonly dismissRisk?: string } | undefined {
  const held = stored.held
  if (held === undefined || stored.state !== 'failed' || held.ending === undefined) return undefined
  const swap = shortened(held.expected.to)
  switch (held.ending) {
    case 'may-arrive': return {
      now: `It stopped: the network has not shown Bitcoin transaction ${shortened(held.txid)} for three days. It may still arrive, and if it does it is this payment: Orivon reads for it at every start and once an hour, and goes on with this payment when the network shows it.`,
      ifItStops: 'A new payment from the same address spends the same coins, so that only one of the two can be mined, and is refused when those coins cannot pay it or when the network now shows this one. Dismissing this stops that: a payment after it may be mined beside this one.',
      dismissRisk: SEND_DISMISS_RISK
    }
    case 'watched-lockup': {
      const block = held.refundAfterBlock === undefined ? '' : ` after block ${String(held.refundAfterBlock)}`
      return {
        now: `It stopped: the coins sent to the swap at ${swap} were not on the chain three days after they were last seen. Orivon keeps watching it, at every start and once an hour, with no end date.`,
        ifItStops: `If the coins appear, a refund${block} to a new address of your own is asked of you to sign, and if the service claimed them the payment is done. Dismissing this ends the watch: coins that appear later are not taken back.`,
        dismissRisk: WATCH_DISMISS_RISK
      }
    }
    case 'superseded': return {
      now: `It stopped: a coin Bitcoin transaction ${shortened(held.txid)} spends was spent by another payment of yours that a block holds, so it can no longer be mined.`,
      ifItStops: 'Nothing was taken from your wallet by this transaction, and nothing is locked by it.'
    }
    case 'lockup-refunded': return {
      now: `It stopped: a refund signed with your key took the coins sent to the swap at ${swap} back to your wallet. The watch has ended.`,
      ifItStops: 'Your funds are back in your wallet.'
    }
    case 'lockup-spent-elsewhere': return {
      now: `It stopped: the coins sent to the swap at ${swap} were spent by a transaction that is neither the service's claim nor your refund. The watch has ended.`,
      ifItStops: 'Orivon cannot say where they went. A cooperative close by the service looks like this: look in your wallet\'s activity for coins that came back, and ask the swap service if the payee was not paid. Dismiss this note when you are done.'
    }
    case 'watch-ended': return {
      now: `It stopped: the record of the swap at ${swap} is gone or does not match the payment, so Orivon no longer reads the chain for its coins. The watch has ended.`,
      ifItStops: 'Orivon cannot take coins that appear at the swap address back without the record. Look for the lockup transaction in your wallet\'s activity if you need to follow them, and dismiss this note when you are done.'
    }
    case 'swap-settled': return {
      now: `It stopped: the swap at ${swap} is settled in Orivon's records, so Orivon no longer reads the chain for its coins. The watch has ended.`,
      ifItStops: 'If the payment was paid or the coins came back, your wallet\'s activity shows it. Dismiss this note when you are done.'
    }
  }
}

/** What the panel says of a send the site was told had failed that a node showed afterwards, while it goes on and when it is paid. */
function lateWords (stored: StoredLeg): { readonly now: string, readonly ifItStops: string } {
  if (stored.state === 'done') return { now: 'Done: the network showed this payment after the site was told it had failed, and it was paid. The site may ask for it again: paying again would pay twice.', ifItStops: 'Nothing more is due. Dismiss this note when you no longer need it.' }
  return { now: 'Now: the network now shows this payment, which the site was told had failed. It is going on and it is this payment: until it is done, a new payment from this address spends the same coins, and is refused when they cannot pay it.', ifItStops: ifItStopsWords(stored) }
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
    const kept = keptWords(current)
    const holding = heldSteps(payment, context.holds).length > 0
    return {
      id: payment.id,
      title,
      status: 'stopped',
      legs,
      now: kept?.now ?? (holding && sure ? SURE_WORDS : siteSure ? SITE_SURE_WORDS : `It stopped: ${stopWords(current)}.`),
      ifItStops: [kept?.ifItStops ?? fundsWords(payment), ...holding ? [HELD_STEP_WORDS] : [], ...siteLetGo ? [SITE_HOLD_WORDS] : []].join(' '),
      actions: siteLetGo ? ['dismiss', 'let-go'] : ['dismiss'],
      ...(kept?.dismissRisk === undefined ? {} : { dismissRisk: kept.dismissRisk })
    }
  }
  const stuck = stuckBehind(payment, context.holds)
  if (stuck !== undefined) {
    return { id: payment.id, title, status: 'active', legs, now: sure ? SURE_STUCK_WORDS(stuck.missing) : STUCK_WORDS(stuck.missing), ifItStops: STUCK_STOPS(stuck.missing), actions: ['dismiss'] }
  }
  const letGo = letGoOf(payment, context.holds)
  if (letGo !== undefined) return { id: payment.id, title, status: 'active', legs, now: LET_GO_WORDS, ifItStops: LET_GO_STOPS(letGo), actions: [] }
  const finished = currentAt === -1
  const refunded = payment.legs.some((stored) => stored.state === 'refunded')
  // A late-paid leg is told of whichever leg it is; while the payment goes on it is the current leg that is spoken of.
  const lateLeg = finished ? payment.legs.find(isLate) : isLate(current) ? current : undefined
  const late = lateLeg === undefined ? undefined : lateWords(lateLeg)
  const tried = !parked && isTriedSend(current)
  // Not yet signed, parked and past what the site accepts: the runner ends it at its deadline, and until it does it is not offered a second asking.
  const lapsed = parked && !finished && payment.deadlineAt !== undefined && context.now !== undefined && context.now >= payment.deadlineAt && (current.state === 'quoted' || current.state === 'awaiting-signature')
  return {
    id: payment.id,
    title,
    status: finished ? (refunded ? 'stopped' : 'done') : parked ? 'waiting' : 'active',
    legs,
    now: late?.now ?? (finished ? nowWords(current, at) : lapsed ? DEADLINE_WAIT_NOW : reason === 'waiting-refund-account' ? refundAccountWords(context.accounts?.get(payment.id)) : reason === 'fee-not-covered' ? feeWaitWords(current, context.feeWaits?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : waitsForAddress ? addressWaitWords(holderOf(payments, context.waiting?.get(payment.id)), context.holds) : parked && refundAt === -1 ? (siteSure ? SITE_SURE_WORDS : `It is waiting: ${reasonWords(reason)}.`) : nowWords(current, at)),
    ifItStops: late?.ifItStops ?? (reason === 'fee-not-covered' ? fundsWords(payment) : siteLetGo ? `${ifItStopsWords(current)} ${SITE_HOLD_WORDS}` : ifItStopsWords(current)),
    actions: lapsed ? [] : parked ? ['ask-again', ...siteLetGo ? ['let-go' as const] : []] : finished && (refunded || payment.legs.some(isLatePaid)) || tried ? ['dismiss'] : [],
    ...(tried ? { dismissRisk: dismissRiskOf(current) } : {})
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context, payments))
  const unreadable = context.unreadable.map((_, at): PaymentItemView => ({ id: `unreadable-${String(at)}`, title: 'A saved payment', status: 'stopped', legs: [], now: 'Orivon could not read this saved payment, so it did nothing with it.', ifItStops: 'Nothing was done with it.', actions: ['dismiss'] }))
  return { items: [...items, ...unreadable], active: payments.filter((payment) => isActive(payment)).length }
}
