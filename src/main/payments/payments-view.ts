// The "Payments in progress" panel as plain data, and the words of a stuck payment. Every sentence is Orivon's own for the state a leg is
// in; what a facilitator or a network said is never shown, and what the file holds is shown only after it was read as a leg of this version.
import type { Leg } from '../../payments/types.js'
import { shown } from '../wallet/wallet-popover-view.js'
import type { PaymentItemView, PaymentLegView, PaymentsView } from '../wallet/wallet-popover-view.js'
import { NOT_SENT_FAILURE } from './executors/executor.js'
import type { SentStep } from './executors/executor.js'
import type { StopReason, StoredLeg, StoredPayment } from './in-progress-model.js'
import { isFinishedState } from './leg-states.js'
import { putBackWords } from './kept-file.js'
import { assetWords as networkAssetWords } from './payment-routes.js'

/** Why a payment waits for the person or a fix and is asked no more: a stop reason, or a swap its refund cannot be run from because no swap of the file locks to its address. */
export type ParkReason = StopReason | 'swap-not-found'

export type ProblemReason = ParkReason | 'slow' | 'unreadable' | 'waiting-swaps-file' | 'swap-in-copy'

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
  unreadable: 'a saved payment could not be read',
  'waiting-swaps-file': 'the file of Lightning swaps cannot be read yet, so a swap cannot be followed or refunded',
  'swap-not-found': 'the swap a payment is of is not in the file of Lightning swaps, so this version can neither follow nor refund it',
  'swap-in-copy': 'the swap a payment is of is not in the file of Lightning swaps, and may be in a copy of it that was set aside'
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

/** How many saved payments this version could not read the panel names one by one; the others are named as these are dismissed. */
export const MAX_UNREADABLE_SHOWN = 8

export const SWAPS_WAIT_WORDS = 'Now: Orivon cannot use its file of Lightning swaps yet, so it cannot follow or refund this swap. It reads the file again every minute and goes on by itself once it can; if it stays like this, close any program that holds boltz-swaps.json, use a newer version of Orivon that reads it, or mend it.'

export const SWAP_NOT_FOUND_WORDS = 'Now: Orivon cannot find the swap this refund is of in its file of Lightning swaps, so it cannot refund it here. If the file holds a record this version cannot read, a newer version of Orivon may read it as this swap: keep boltz-swaps.json and do not edit it.'

/** The refund waits for a swap that is not in the file while a copy of the file is kept beside it: the swap may be in the copy, which no version reads where it is. */
export const swapInCopyWords = (copy: string, refund = true): string =>
  `Now: Orivon cannot find the swap this ${refund ? 'refund' : 'payment'} is of in its file of Lightning swaps, ${refund ? '' : 'so it cannot follow it, or refund it if it stalls, '}but a copy of that file is kept beside it as ${copy}. Keep that copy: the swap may be in it. No version reads it where it is: ${putBackWords('boltz-swaps.json', 'the swaps made since')}, to ${refund ? 'refund' : 'follow and refund'} this swap.`

/** The swap a payment is of, sent and not yet due a refund, is not in the file of Lightning swaps, and no copy of the file is kept. */
export const SWAP_LOST_WORDS = 'Now: Orivon cannot find the swap this payment is of in its file of Lightning swaps, so it cannot follow it, or refund it if it stalls. If the file holds a record this version cannot read, a newer version of Orivon may read it as this swap: keep boltz-swaps.json and do not edit it.'

const keptSwapsWords = (count: number): string => `Orivon's file of Lightning swaps holds ${String(count)} ${count === 1 ? 'record' : 'records'} this version cannot read. ${count === 1 ? 'It stays' : 'They stay'} in boltz-swaps.json as written and Orivon makes no refund from ${count === 1 ? 'it' : 'them'}.`

const KEPT_SWAPS_IF_IT_STOPS = 'If one is a swap of yours with coins locked to it, a version of Orivon that reads it can refund it, so keep boltz-swaps.json and do not edit it.'

const asideSwapsWords = (copies: readonly string[]): string => `Orivon keeps ${copies.length === 1 ? 'a copy' : `${String(copies.length)} copies`} of its file of Lightning swaps beside it, the latest ${copies[copies.length - 1] ?? ''}. A swap that was only in ${copies.length === 1 ? 'it' : 'one'} is not refunded by this version.`

const ASIDE_SWAPS_IF_IT_STOPS = `If one is a swap of yours with coins locked to it, keep the copy and do not edit it. No version reads it where it is: ${putBackWords('boltz-swaps.json', 'the swaps made since')}, to refund it.`

export const PAYMENTS_FILE_WORDS = 'Orivon could not read its file of payments in progress, or keep a copy of it, so it starts no payment and does not follow the payments in it, refunds included, until it can. Close any program that holds payments/in-progress.json in your profile folder and make sure Orivon may change it, then restart Orivon. Do not delete the file: it may hold a payment or a refund that is under way.'

export const PAYMENTS_FOREIGN_WORDS = 'Orivon\'s file of payments in progress is not one this version reads (a newer version of Orivon may have written it), so it starts no payment and does not follow the payments in it, refunds included. The file stays where it is, with a copy beside it. A newer version can follow them; or set the file aside here to go on without it.'

const PAYMENTS_FOREIGN_IF_IT_STOPS = `Setting it aside moves the file to a name of its own beside it, and this version then follows nothing that it held. No version reads it there: ${putBackWords('in-progress.json', 'the payments made since', 'payments/in-progress.json')}, to follow the payments again.`

export const SWAPS_FOREIGN_WORDS = 'Orivon\'s file of Lightning swaps is not one this version reads (a newer version of Orivon may have written it), so it starts no Lightning payment and neither follows nor refunds a swap in it. The file stays where it is, with a copy beside it. A newer version can refund them; or set the file aside here to go on without it.'

const SWAPS_FOREIGN_IF_IT_STOPS = `Setting it aside moves the file to a name of its own beside it, and this version then refunds no swap that it held. No version reads it there: ${putBackWords('boltz-swaps.json', 'the swaps made since')}, to refund them.`

export const SWAPS_BLOCKED_NOTE = 'Orivon could not read its file of Lightning swaps, so it starts no Lightning payment and neither follows nor refunds a swap in it. It reads the file again every minute. Close any program that holds boltz-swaps.json in your profile folder and make sure Orivon may change it.'

/** What a readable saved payment kept only for want of room is told as: it is not the file that cannot be read. */
export const ROOM_PAYMENT_WORDS = 'Orivon follows as many saved payments as it holds at once, and this one did not fit, so in this run it sends, follows and refunds nothing of it.'
export const ROOM_PAYMENT_IF_IT_STOPS = 'It stays in the file and is read again at the next start, if there is room. Dismiss deletes it from Orivon\'s file of payments: no version of Orivon can follow or refund it afterwards.'

/** What a saved payment this version does not use is told as, in the panel; Dismiss takes it out of the file for every version. */
export const UNREAD_PAYMENT_WORDS = 'Orivon cannot read this saved payment, so it sends, follows and refunds nothing of it.'
export const UNREAD_PAYMENT_IF_IT_STOPS = 'If a newer version of Orivon made it, that version can still follow it. Dismiss deletes it from Orivon\'s file of payments: no version of Orivon can follow or refund it afterwards.'

const PAYMENT_ID = /^[0-9a-f]{16}$/

export interface ViewContext {
  /** Payments whose leg waits for the person, by the reason it was parked: asked once this launch and answered with no decision. */
  readonly parked: ReadonlyMap<string, ParkReason>
  /** Payments whose current leg waits for an earlier payment from its address to be sent. */
  readonly waiting?: ReadonlySet<string>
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
  /** The time now: a payment that waits for the person past its deadline is told as ended, not offered Ask again. */
  readonly now?: number
}

const isActive = (payment: StoredPayment): boolean => payment.legs.some((stored) => !isFinishedState(stored.state)) && !payment.legs.some((stored) => stored.state === 'failed')

function itemOf (payment: StoredPayment, context: ViewContext): PaymentItemView {
  const reason = context.parked.get(payment.id)
  const parked = reason !== undefined
  const waitsOnFile = context.swapsWait?.has(payment.id) === true
  const inCopy = context.swapInCopy?.has(payment.id) === true ? (context.asideSwaps ?? []).at(-1) ?? 'a copy' : undefined
  const lost = reason === 'swap-not-found'
  const title = `${payment.amount} ${payment.unit.symbol} to ${siteWords(payment.payer)}`
  const failedAt = payment.legs.findIndex((stored) => stored.state === 'failed')
  const refundAt = payment.legs.findIndex((stored) => stored.state === 'refund-pending')
  const currentAt = failedAt !== -1 ? failedAt : refundAt !== -1 ? refundAt : payment.legs.findIndex((stored) => !isFinishedState(stored.state))
  const at = currentAt === -1 ? payment.legs.length - 1 : currentAt
  const current = payment.legs[at] as StoredLeg
  const refunding = current.state === 'refund-pending'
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
    status: finished ? (refunded ? 'stopped' : 'done') : parked || waitsOnFile || inCopy !== undefined ? 'waiting' : 'active',
    legs,
    now: waitsOnFile ? SWAPS_WAIT_WORDS : inCopy !== undefined ? swapInCopyWords(inCopy, refunding) : lost ? (refunding ? SWAP_NOT_FOUND_WORDS : SWAP_LOST_WORDS) : finished ? nowWords(current, at) : lapsed ? DEADLINE_WAIT_NOW : reason === 'waiting-refund-account' ? refundAccountWords(context.accounts?.get(payment.id)) : reason === 'fee-not-covered' ? feeWaitWords(current, context.feeWaits?.get(payment.id)) : reason === 'waiting-signature' && refundAt === -1 ? 'Now: waiting for your signature' : waitsForAddress ? ADDRESS_WAIT_NOW : parked && refundAt === -1 ? `It is waiting: ${reasonWords(reason)}.` : nowWords(current, at),
    ifItStops: reason === 'fee-not-covered' ? fundsWords(payment) : ifItStopsWords(current),
    actions: lapsed ? [] : parked && !lost ? ['ask-again'] : finished && refunded ? ['dismiss'] : []
  }
}

export function paymentsViewOf (payments: readonly StoredPayment[], context: ViewContext): PaymentsView {
  const items = payments.map((payment) => itemOf(payment, context))
  const shown = Math.min(context.unreadable, MAX_UNREADABLE_SHOWN)
  const more = context.unreadable > shown ? ` ${String(context.unreadable)} could not be read in all; the rest show as these are dismissed.` : ''
  const keptPayments = context.unreadable - (context.setAside === undefined ? 0 : 1)
  const unreadable = Array.from({ length: shown }, (_, at): PaymentItemView => {
    const tail = at === shown - 1 ? more : ''
    if (at >= keptPayments) {
      return { id: `unreadable-${String(at)}`, title: 'Saved payments', status: 'stopped', legs: [], now: `Orivon kept its file of payments in progress as ${context.setAside ?? 'a copy'} beside it and went on with none, so it follows and refunds nothing of what it held.${tail}`, ifItStops: `Keep the copy. No version reads it where it is: it can be mended by hand, or you can ${putBackWords('in-progress.json', 'the payments made since', 'payments/in-progress.json')}, to follow its payments again. Dismiss only takes this note away.`, actions: ['dismiss'] }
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
    ...(aside.length === 0 || context.swapsBlocked === true ? [] : [{ id: 'swaps-aside', title: 'Lightning swaps', status: 'stopped' as const, legs: [], now: asideSwapsWords(aside), ifItStops: ASIDE_SWAPS_IF_IT_STOPS, actions: [] }])
  ]
  return { items: [...items, ...unreadable, ...notes], active: payments.filter((payment) => isActive(payment)).length }
}
