// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { Ending, RequestHold, SentStep } from './executors/executor.js'
import type { HoldNote } from './executors/nonce-ledger.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { putBackWords } from './kept-file.js'
import { addressWaitWords, requestWords } from './address-wait-words.js'
import { heldSteps, letGoOf, siteHoldOf, stuckBehind } from './payment-holds.js'
import type { HoldsRead } from './payment-holds.js'
import { awayWords, holdsKeptKey, KEPT_DISMISS_RISK, saidWords, STEP_IF_IT_STOPS, STEP_NOW, stepAccountWords } from './payments-step-words.js'
import type { AwayIntegration } from './runner-types.js'
import { assetWords as networkAssetWords } from './payment-routes.js'
import { titleOf } from './payment-title.js'

export { ADDRESS_WAIT_NOW, isAddressWait } from './address-wait-words.js'

/** Why a payment waits for the person or a fix and is asked no more: a stop reason, or a swap its refund cannot be run from because no swap of the file locks to its address. */
export type ParkReason = StopReason | 'swap-not-found'

export type ProblemReason = ParkReason | 'slow' | 'unreadable' | 'waiting-swaps-file' | 'swap-in-copy' | 'may-arrive' | 'paid-late' | 'watched-swap' | 'superseded' | 'lockup-refunded' | 'lockup-spent-elsewhere' | 'watch-ended' | 'swap-settled'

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
  'waiting-swaps-file': 'the file of Lightning swaps cannot be read yet, so a swap cannot be followed or refunded',
  'swap-not-found': 'the swap a payment is of is not in the file of Lightning swaps, so this version can neither follow nor refund it',
  'swap-in-copy': 'the swap a payment is of is not in the file of Lightning swaps, and may be in a copy of it that was set aside',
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

/** `reasonWords`, naming the request of a site when that is what held the address of a payment that stopped for it. */
const reasonWordsOf = (reason: ProblemReason, request: RequestHold | undefined): string => reason === 'address-held' && request !== undefined ? requestWords(request) : reasonWords(reason)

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
export const stopWords = (stored: StoredLeg, request?: RequestHold): string => {
  const reason = stored.stop ?? 'check-failed'
  return reason === 'fee-not-covered' ? `the paying address did not hold enough for a step and its network fee, which is paid in ${feeAssetWords(stored.leg)}, so nothing more was sent` : reasonWordsOf(reason, request)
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
    case 'refund-pending': return stored.held?.key === undefined ? 'Now: your refund is waiting for your signature' : STEP_NOW
    case 'refunded': return 'Your funds came back to your wallet'
  }
}

/** What happens if the leg stops, from the lock's own height or length when it has one, else from the kind of leg. */
export function ifItStopsWords (stored: StoredLeg): string {
  const block = stored.held?.refundAfterBlock
  if (block !== undefined) return `If it stops: refund after block ${String(block)}`
  if (stored.state === 'refund-pending' && stored.held?.key !== undefined) return STEP_IF_IT_STOPS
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

/** What a payment that stopped for a transaction a site sent from its address says of it and of what Let go does, and what the first press of Let go shows (the second does it). */
const SITE_HOLD_WORDS = 'A transaction a site sent from this address was not in a block yet, so this payment did not begin. Let go stops waiting for it, and a payment from this address may then replace it, so the site\'s transaction may not be paid. Orivon keeps this wait in memory only: when it restarts, the wait ends the same way.'
const SITE_SURE_WORDS = 'Press Let go again to stop waiting for the site\'s transaction. A payment from this address may then replace it, and it may not be paid.'

/** What dismissing a payment that holds its address risks, read between the two presses of Dismiss (`dismissRisk`): the second press does it. */
const SURE_WORDS = 'Dismissing this stops the wait for it. Orivon will no longer follow it, and it may still be mined later.'
const SURE_STUCK_WORDS = (missing: number): string => `Dismissing this lets go of this address. Orivon goes on following this payment. ${PAID_TOO(missing)}`

/** What a payment reads once the person let go of the address it was stuck behind: it is still followed, and still the site's payment. */
const LET_GO_WORDS = 'Now: sent, and still followed. You let it go while it waited behind a missing transaction.'
const LET_GO_STOPS = (note: HoldNote & { readonly letGo: number }): string => note.first === true
  ? 'It is first in line: nothing from this address is ahead of it, and it goes on when a node takes it into a block. It will then most likely be paid too, so paying this site again may pay twice. If the network drops it instead, it ends as not paid.'
  : note.taken === true
    ? 'It goes on when the transactions before it from this address are mined, and it will then most likely be paid too, so paying this site again may pay twice. If the network drops it instead, it ends as not paid.'
    : `${PAID_TOO(note.letGo)} To let it through yourself, send a transaction numbered ${String(note.letGo)} from this address in another wallet. If the network drops it instead, it ends as not paid.`

/** The Account a refund waits for, named when the swap kept its name; the name is the Account's own text, so it is shown bounded and on one line. */
function refundAccountWords (name: string | undefined): string {
  const who = name === undefined ? 'the Account' : `${shown(name, ACCOUNT_SHOWN)}, the Account`
  return `Now: your refund waits for ${who} this swap was made with. Make it the main Account to sign the refund, then use Ask again.`
}

/** How many saved payments this version could not read the panel names one by one; the others are named as these are dismissed. */
export const MAX_UNREADABLE_SHOWN = 8

export const SWAPS_WAIT_WORDS = 'Now: Orivon cannot use its file of Lightning swaps yet, so it cannot follow or refund this swap. It reads the file again every minute and goes on by itself once it can; if it stays like this, close any program that holds boltz-swaps.json, use a newer version of Orivon that reads it, or mend it.'

export const SWAP_NOT_FOUND_WORDS = 'Now: Orivon cannot find the swap this refund is of in its file of Lightning swaps, so it cannot refund it here. If the file holds a record this version cannot read, a newer version of Orivon may read it as this swap: keep boltz-swaps.json and do not edit it.'

/** The refund waits for a swap that is not in the file while copies of the file are kept beside it, `copy` the latest of `copies` (undefined before the copies are listed): the swap may be in any, which no version reads where it is. */
export const swapInCopyWords = (copy: string | undefined, refund = true, copies = 1): string => {
  const kept = copies <= 1 ? `a copy of that file is kept beside it${copy === undefined ? '' : ` as ${copy}`}. Keep that copy: the swap may be in it. No version reads it where it is` : `copies of that file are kept beside it, the latest as ${copy ?? 'one of them'}. Keep every copy: the swap may be in any of them. No version reads a copy where it is`
  return `Now: Orivon cannot find the swap this ${refund ? 'refund' : 'payment'} is of in its file of Lightning swaps, ${refund ? '' : 'so it cannot follow it, or refund it if it stalls, '}but ${kept}: ${putBackWords('boltz-swaps.json', 'the swaps made since', { listed: true })}, to ${refund ? 'refund' : 'follow and refund'} this swap.`
}

/** The swap a payment is of, sent and not yet due a refund, is not in the file of Lightning swaps, and no copy of the file is kept. */
export const SWAP_LOST_WORDS = 'Now: Orivon cannot find the swap this payment is of in its file of Lightning swaps, so it cannot follow it, or refund it if it stalls. If the file holds a record this version cannot read, a newer version of Orivon may read it as this swap: keep boltz-swaps.json and do not edit it.'

const keptSwapsWords = (count: number): string => `Orivon's file of Lightning swaps holds ${String(count)} ${count === 1 ? 'record' : 'records'} this version cannot read. ${count === 1 ? 'It stays' : 'They stay'} in boltz-swaps.json as written and Orivon makes no refund from ${count === 1 ? 'it' : 'them'}.`

const KEPT_SWAPS_IF_IT_STOPS = 'If one is a swap of yours with coins locked to it, a version of Orivon that reads it can refund it, so keep boltz-swaps.json and do not edit it.'

const asideSwapsWords = (copies: readonly string[]): string => `Orivon keeps ${copies.length === 1 ? 'a copy' : `${String(copies.length)} copies`} of its file of Lightning swaps beside it, the latest ${copies[copies.length - 1] ?? ''}. A swap that was only in ${copies.length === 1 ? 'it' : 'one'} is not refunded by this version.`

const asideSwapsIfItStops = (copies: number): string => `If one is a swap of yours with coins locked to it, keep ${copies === 1 ? 'the copy' : 'every copy'} and do not edit ${copies === 1 ? 'it' : 'them'}. No version reads ${copies === 1 ? 'it' : 'a copy'} where it is: ${putBackWords('boltz-swaps.json', 'the swaps made since', { listed: true })}, to refund it.`

export const PAYMENTS_FILE_WORDS = 'Orivon could not read its file of payments in progress, or keep a copy of it, so it starts no payment and does not follow the payments in it, refunds included, until it can. Close any program that holds payments/in-progress.json in your profile folder and make sure Orivon may change it, then restart Orivon. Do not delete the file: it may hold a payment or a refund that is under way.'

export const PAYMENTS_FOREIGN_WORDS = 'Orivon\'s file of payments in progress is not one this version reads (a newer version of Orivon may have written it), so it starts no payment and does not follow the payments in it, refunds included. The file stays where it is, with a copy beside it. A newer version can follow them; or set the file aside here to go on without it.'

const PAYMENTS_FOREIGN_IF_IT_STOPS = `Setting it aside moves the file to a name of its own beside it, and this version then follows nothing that it held. No version reads it there: ${putBackWords('in-progress.json', 'the payments made since', { shown: 'payments/in-progress.json' })}, to follow the payments again.`

export const SWAPS_FOREIGN_WORDS = 'Orivon\'s file of Lightning swaps is not one this version reads (a newer version of Orivon may have written it), so it starts no Lightning payment and neither follows nor refunds a swap in it. The file stays where it is, with a copy beside it. A newer version can refund them; or set the file aside here to go on without it.'

const SWAPS_FOREIGN_IF_IT_STOPS = `Setting it aside moves the file to a name of its own beside it, and this version then refunds no swap that it held. No version reads it there: ${putBackWords('boltz-swaps.json', 'the swaps made since', { listed: true })}, to refund them.`

export const SWAPS_BLOCKED_NOTE = 'Orivon could not read its file of Lightning swaps, so it starts no Lightning payment and neither follows nor refunds a swap in it. It reads the file again every minute. Close any program that holds boltz-swaps.json in your profile folder and make sure Orivon may change it.'

/** What a readable saved payment kept only for want of room is told as: it is not the file that cannot be read. */
export const ROOM_PAYMENT_WORDS = 'Orivon follows as many saved payments as it holds at once, and this one did not fit, so in this run it sends, follows and refunds nothing of it.'
export const ROOM_PAYMENT_IF_IT_STOPS = 'It stays in the file and is read again at the next start, if there is room. Dismiss deletes it from Orivon\'s file of payments: no version of Orivon can follow or refund it afterwards.'

/** What a saved payment this version does not use is told as, in the panel; Dismiss takes it out of the file for every version. */
export const UNREAD_PAYMENT_WORDS = 'Orivon cannot read this saved payment, so it sends, follows and refunds nothing of it.'
export const UNREAD_PAYMENT_IF_IT_STOPS = 'If a newer version of Orivon made it, that version can still follow it. Dismiss deletes it from Orivon\'s file of payments: no version of Orivon can follow or refund it afterwards.'

const PAYMENT_ID = /^[0-9a-f]{16}$/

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
  readonly parked: ReadonlyMap<string, ParkReason>
  /** Payments whose current leg waits for an earlier payment from its address to go through, with the id of the transaction that holds it when the ledger told. */
  readonly waiting?: ReadonlyMap<string, string | undefined>
  /** What the nonce ledger knows of the transactions that hold an address. */
  readonly holds?: HoldsRead
  /** The transaction that held the address of each payment that stopped for it, while main remembers it. */
  readonly heldBy?: ReadonlyMap<string, string>
  /** The request of a site that held the address of each payment that stopped for it, told at once, while main remembers it. */
  readonly requests?: ReadonlyMap<string, RequestHold>
  /** Payments whose Let go was pressed once and waits for the second press. */
  readonly letGoArmed?: ReadonlySet<string>
  /** The Account a parked refund waits for, by payment id, for a swap that kept its name. */
  readonly accounts?: ReadonlyMap<string, string>
  /** How many saved payments could not be read, which the panel names by `unreadable-<n>`; a file set aside as a whole counts as one more, after them. */
  readonly unreadable: number
  /** The id each saved payment kept as written says it has, in the file's order: it tells the rows apart, and is shown only when it is the shape of an id. */
  readonly unreadableNames?: readonly (string | undefined)[]
  /** The name the file of payments in progress was set aside under, when it was in this launch: the last of the unreadable rows is about it. */
  readonly setAside?: string
  /** Payments whose current leg waits for the file of Lightning swaps to be readable, by payment id. */
  readonly swapsWait?: ReadonlySet<string>
  /** Refunds that wait for a swap that is not in the file while a copy of it is kept, by payment id; the panel names the latest of `asideSwaps`. */
  readonly swapInCopy?: ReadonlySet<string>
  /** How many records of the file of Lightning swaps are kept unread. */
  readonly keptSwaps?: number
  /** The copies of the file of Lightning swaps that were set aside, oldest first. */
  readonly asideSwaps?: readonly string[]
  /** What each saved payment kept as written is, in the file's order: one this version cannot read, or a readable one kept only for want of room. */
  readonly unreadableKinds?: readonly ('unread' | 'room')[]
  /** The file of payments in progress is left as it is, being unusable. */
  readonly fileBlocked?: boolean
  /** The file of payments in progress is one this version does not read, which the person may set aside. */
  readonly fileCanSetAside?: boolean
  /** The file of Lightning swaps is left as it is, being unusable, and whether the person may set it aside. */
  readonly swapsBlocked?: boolean
  readonly swapsCanSetAside?: boolean
  /** Why a payment parked for its network fee waits, by payment id. */
  readonly feeWaits?: ReadonlyMap<string, FeeWait>
  /** The integration each payment waits for, by payment id, when it is off or gone. */
  readonly away?: ReadonlyMap<string, AwayIntegration>
  /** The time now: a payment that waits for the person past its deadline is told as ended, not offered Ask again. */
  readonly now?: number
}

const isActive = (payment: StoredPayment): boolean => payment.legs.some((stored) => !isFinishedState(stored.state)) && !payment.legs.some((stored) => stored.state === 'failed')

/** The payment whose transaction `txid` is, among `payments`: the one that holds the address a waiting payment waits for. */
const holderOf = (payments: readonly StoredPayment[], txid: string | undefined): StoredPayment | undefined => txid === undefined ? undefined : payments.find((payment) => payment.legs.some((stored) => stored.held?.txid === txid || stored.pending?.txid === txid))

function itemOf (payment: StoredPayment, context: ViewContext, payments: readonly StoredPayment[]): PaymentItemView {
  const reason = context.parked.get(payment.id)
  const parked = reason !== undefined
  const waitsOnFile = context.swapsWait?.has(payment.id) === true
  const copiesKept = context.asideSwaps ?? []
  const inCopy = context.swapInCopy?.has(payment.id) === true
  const lost = reason === 'swap-not-found'
  const title = titleOf(payment)
  const failedAt = payment.legs.findIndex((stored) => stored.state === 'failed')
  const refundAt = payment.legs.findIndex((stored) => stored.state === 'refund-pending')
  const currentAt = failedAt !== -1 ? failedAt : refundAt !== -1 ? refundAt : payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const at = currentAt === -1 ? payment.legs.length - 1 : currentAt
  const current = payment.legs[at] as StoredLeg
  const refunding = current.state === 'refund-pending'
  const waitsForAddress = context.waiting?.has(payment.id) === true && current.state === 'awaiting-signature'
  // A payment that stopped for its address, or waits for it to be free, while a transaction of a site is what holds it can be let go of the wait.
  const siteLetGo = siteHoldOf(payments, context.heldBy?.get(payment.id), context.holds) !== undefined && (failedAt !== -1 ? current.stop === 'address-held' : reason === 'address-held')
  const siteSure = siteLetGo && context.letGoArmed?.has(payment.id) === true
  // A leg that waits for the network fee asks for no signature of the person's now, and holds nothing on the tab it was paid on: it reads as waiting, as one held for its address does.
  const waitsForFee = reason === 'fee-not-covered' && current.state === 'awaiting-signature'
  const legs = payment.legs.map((stored, index) => ({ icon: (waitsForAddress || waitsForFee) && index === at ? 'waiting' as const : icon(stored, parked), text: legText(stored.leg) }))
  if (failedAt !== -1) {
    const kept = keptWords(current)
    const holding = heldSteps(payment, context.holds).length > 0
    const risk = [kept?.dismissRisk, holdsKeptKey(payment) ? KEPT_DISMISS_RISK : undefined, holding ? SURE_WORDS : undefined].filter((words) => words !== undefined).join(' ')
    return {
      id: payment.id,
      title,
      status: 'stopped',
      legs,
      now: kept?.now ?? (siteSure ? SITE_SURE_WORDS : `It stopped: ${stopWords(current, context.requests?.get(payment.id))}.${saidWords(current)}`),
      ifItStops: [kept?.ifItStops ?? fundsWords(payment), ...holding ? [HELD_STEP_WORDS] : [], ...siteLetGo ? [SITE_HOLD_WORDS] : []].join(' '),
      actions: siteLetGo ? ['dismiss', 'let-go'] : ['dismiss'],
      ...(risk === '' ? {} : { dismissRisk: risk })
    }
  }
  const stuck = stuckBehind(payment, context.holds)
  if (stuck !== undefined) {
    return { id: payment.id, title, status: 'active', legs, now: STUCK_WORDS(stuck.missing), ifItStops: STUCK_STOPS(stuck.missing), actions: ['dismiss'], dismissRisk: SURE_STUCK_WORDS(stuck.missing) }
  }
  const letGo = letGoOf(payment, context.holds)
  if (letGo !== undefined) return { id: payment.id, title, status: 'active', legs, now: LET_GO_WORDS, ifItStops: LET_GO_STOPS(letGo), actions: [] }
  const finished = currentAt === -1
  const refunded = payment.legs.some((stored) => stored.state === 'refunded')
  const dismissable = finished && (refunded || payment.legs.some(isLatePaid))
  // A late-paid leg is told of whichever leg it is; while the payment goes on it is the current leg that is spoken of.
  const lateLeg = finished ? payment.legs.find(isLate) : isLate(current) ? current : undefined
  const late = lateLeg === undefined ? undefined : lateWords(lateLeg)
  // A lockup parked as lost (its swap is not in the file) is a tried send too: it is let go with Dismiss, never asked for again, since no asking finds the swap.
  const tried = (!parked || lost) && isTriedSend(current)
  const away = finished ? undefined : context.away?.get(payment.id)
  const risks = [tried ? dismissRiskOf(current) : dismissable && heldSteps(payment, context.holds).length > 0 ? SURE_WORDS : undefined, (tried || dismissable) && holdsKeptKey(payment) ? KEPT_DISMISS_RISK : undefined].filter((words) => words !== undefined).join(' ')
  // Not yet signed, parked and past what the site accepts: the runner ends it at its deadline, and until it does it is not offered a second asking.
  const lapsed = parked && !finished && payment.deadlineAt !== undefined && context.now !== undefined && context.now >= payment.deadlineAt && (current.state === 'quoted' || current.state === 'awaiting-signature')
  return {
    id: payment.id,
    title,
    status: finished ? (refunded ? 'stopped' : 'done') : parked || waitsOnFile || inCopy || away !== undefined ? 'waiting' : 'active',
    legs,
    now: late?.now ?? (away !== undefined ? awayWords(away) : waitsOnFile ? SWAPS_WAIT_WORDS : inCopy ? swapInCopyWords(copiesKept.at(-1), refunding, copiesKept.length) : lost ? (refunding ? SWAP_NOT_FOUND_WORDS : SWAP_LOST_WORDS) : finished ? nowWords(current, at) : lapsed ? DEADLINE_WAIT_NOW : reason === 'waiting-refund-account' ? (current.held?.key === undefined ? refundAccountWords : stepAccountWords)(context.accounts?.get(payment.id)) : reason === 'fee-not-covered' ? feeWaitWords(current, context.feeWaits?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : waitsForAddress ? addressWaitWords(holderOf(payments, context.waiting?.get(payment.id)), context.holds) : parked && refundAt === -1 ? (siteSure ? SITE_SURE_WORDS : `It is waiting: ${reasonWordsOf(reason, context.requests?.get(payment.id))}.`) : nowWords(current, at)) + saidWords(current),
    ifItStops: late?.ifItStops ?? (reason === 'fee-not-covered' ? fundsWords(payment) : siteLetGo ? `${ifItStopsWords(current)} ${SITE_HOLD_WORDS}` : ifItStopsWords(current)),
    actions: lapsed || away !== undefined ? (tried ? ['dismiss'] : []) : parked && !lost ? ['ask-again', ...siteLetGo ? ['let-go' as const] : []] : dismissable || tried ? ['dismiss'] : [],
    ...(risks === '' ? {} : { dismissRisk: risks })
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context, payments))
  const shown = Math.min(context.unreadable, MAX_UNREADABLE_SHOWN)
  const more = context.unreadable > shown ? ` ${String(context.unreadable)} could not be read in all; the rest show as these are dismissed.` : ''
  const keptPayments = context.unreadable - (context.setAside === undefined ? 0 : 1)
  const unreadable = Array.from({ length: shown }, (_, at): PaymentItemView => {
    const tail = at === shown - 1 ? more : ''
    if (at >= keptPayments) {
      return { id: `unreadable-${String(at)}`, title: 'Saved payments', status: 'stopped', legs: [], now: `Orivon kept its file of payments in progress as ${context.setAside ?? 'a copy'} beside it and went on with none, so it follows and refunds nothing of what it held.${tail}`, ifItStops: `Keep the copy. No version reads it where it is: it can be mended by hand, or you can ${putBackWords('in-progress.json', 'the payments made since', { shown: 'payments/in-progress.json' })}, to follow its payments again. Dismiss only takes this note away.`, actions: ['dismiss'] }
    }
    const named = context.unreadableNames?.[at]
    const id = named !== undefined && PAYMENT_ID.test(named) ? `, id ${named.slice(0, 8)}` : ''
    const room = context.unreadableKinds?.[at] === 'room'
    return { id: `unreadable-${String(at)}`, title: `A saved payment (${String(at + 1)}${id})`, status: 'stopped', legs: [], now: `${room ? ROOM_PAYMENT_WORDS : UNREAD_PAYMENT_WORDS}${tail}`, ifItStops: room ? ROOM_PAYMENT_IF_IT_STOPS : UNREAD_PAYMENT_IF_IT_STOPS, actions: ['dismiss'] }
  })
  const kept = context.keptSwaps ?? 0
  // A file left where it is names its copy in its own row; the copies are listed apart only once the file is read or set aside.
  const aside = context.asideSwaps ?? []
  const notes: PaymentItemView[] = [
    ...(context.fileBlocked === true ? [{ id: 'payments-file', title: 'Saved payments', status: 'stopped' as const, legs: [], now: context.fileCanSetAside === true ? PAYMENTS_FOREIGN_WORDS : PAYMENTS_FILE_WORDS, ifItStops: context.fileCanSetAside === true ? PAYMENTS_FOREIGN_IF_IT_STOPS : 'Nothing was done with it.', actions: context.fileCanSetAside === true ? ['set-aside' as const] : [] }] : []),
    ...(context.swapsBlocked === true ? [{ id: 'swaps-file', title: 'Lightning swaps', status: 'stopped' as const, legs: [], now: context.swapsCanSetAside === true ? SWAPS_FOREIGN_WORDS : SWAPS_BLOCKED_NOTE, ifItStops: context.swapsCanSetAside === true ? SWAPS_FOREIGN_IF_IT_STOPS : 'Nothing was done with it.', actions: context.swapsCanSetAside === true ? ['set-aside' as const] : [] }] : []),
    ...(kept === 0 ? [] : [{ id: 'kept-swaps', title: 'Lightning swaps', status: 'stopped' as const, legs: [], now: keptSwapsWords(kept), ifItStops: KEPT_SWAPS_IF_IT_STOPS, actions: [] }]),
    ...(aside.length === 0 || context.swapsBlocked === true ? [] : [{ id: 'swaps-aside', title: 'Lightning swaps', status: 'stopped' as const, legs: [], now: asideSwapsWords(aside), ifItStops: asideSwapsIfItStops(aside.length), actions: [] }])
  ]
  return { items: [...items, ...unreadable, ...notes], active: payments.filter((payment) => isActive(payment)).length }
}
