// What the payment sheet says of the earlier payments that may still arrive (`./pending-payments.ts`): the ones to the same payee or for the same site, whatever pays
// the new payment, and the ones the new payment is built on. Words only: Orivon builds a Bitcoin payment on the coins of a send it holds (`./executors/unresolved-sends.ts`),
// and cannot bind coins it does not hold, so a payment paid from other funds is told it could arrive beside the earlier one. The person decides; nothing here refuses.
import { OWN_SEND_ORIGIN } from '../wallet/own-send-origin.js'
import type { PendingPayment } from './pending-payments.js'

/** The most earlier payments the sheet names; the rest are counted. */
export const MAX_NAMED = 3

/** What the sheet is about to pay, as far as an earlier payment can matter to it. */
export interface PayingNow {
  readonly origin: string
  /** Every address the page said it can be paid at. */
  readonly addresses: readonly string[]
  /** Whether the selected route spends Bitcoin from the Account's address, and the address; undefined when no route is selected or the address could not be read. */
  readonly bitcoin: { readonly spends: boolean, readonly from: string | undefined } | undefined
}

export interface EarlierPayments {
  /** One sentence for each earlier payment named, and one for the rest. */
  readonly lines: readonly string[]
  /** Whether the person is shown anything: the accepting button then takes two presses. */
  readonly warns: boolean
}

const NONE: EarlierPayments = { lines: [], warns: false }

/** The longest site name a sentence carries whole: a host name may run to 253 characters, which would cut the sentence's last clause off. */
const MAX_SITE = 64

const site = (origin: string): string => {
  const host = origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
  return host.length <= MAX_SITE ? host : `${host.slice(0, 40)}...${host.slice(-21)}`
}
const shortened = (value: string): string => value.length <= 24 ? value : `${value.slice(0, 12)}...${value.slice(-8)}`
/** A send made in the wallet page is named by who sent it: no site's name, even `wallet`, reads the same. */
const named = (payment: PendingPayment): string => `${payment.amount} ${payment.unit} ${payment.origin === OWN_SEND_ORIGIN ? 'sent from your wallet' : `for ${site(payment.origin)}`}, to ${shortened(payment.payee)}`

/** Why an earlier payment matters to the new one: it paid a payee the page accepts, it was made for the same site, or the new payment is built on its coins. */
type Concern = 'payee' | 'site' | 'coins'

/** The last clause of a sentence about a payment built on the coins of an earlier one: when the earlier one's coins cannot be spent again, the new payment is refused. */
const NOT_MADE = 'If that cannot be done, the payment is not made.'

/** One that may still arrive: no node shows it. */
function waitingLine (payment: PendingPayment, concern: Concern, bound: boolean | undefined): string {
  if (concern === 'coins') return `This payment is built on the coins of an earlier payment (${named(payment)}) that the network has not shown. Only one of the two can be mined: if this one is, that payment never arrives.`
  const earlier = `An earlier payment (${named(payment)}) was sent and the network has not shown it, so it may still arrive.`
  if (bound === true) return `${earlier} This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. ${NOT_MADE}`
  if (bound === false) return `${earlier} This payment is not built on the same coins, so both could be mined${concern === 'payee' ? ' and you would pay twice.' : '; if this pays for the same thing, you would pay twice.'}`
  return `${earlier} A payment now could be mined beside it.`
}

/** One a node showed after its site was told it had failed: it is being mined. */
function lateLine (payment: PendingPayment, concern: Concern, bound: boolean | undefined): string {
  if (concern === 'coins') return `This payment is built on the coins of an earlier payment (${named(payment)}) that its site was told had failed and is now being mined. Only one of the two can be mined. ${NOT_MADE}`
  const earlier = `An earlier payment (${named(payment)}) that its site was told had failed is now being mined`
  if (bound === true) return `${earlier}. This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. ${NOT_MADE}`
  return `${earlier}; ${concern === 'payee' ? 'paying again pays twice.' : 'if this pays for the same thing, paying again pays twice.'}`
}

/**
 * The sentences for the earlier payments that matter to `paying`. A payment is named when it paid one of the page's addresses or was made for the same site, whichever
 * Account or asset pays now, and when the new payment is a Bitcoin payment from the address that sent it, whoever it was for.
 */
export function earlierPayments (pending: readonly PendingPayment[], paying: PayingNow): EarlierPayments {
  const lines: Array<{ readonly payment: PendingPayment, readonly line: string }> = []
  for (const payment of pending) {
    const concern: Concern = paying.addresses.includes(payment.payee) ? 'payee' : payment.origin === paying.origin ? 'site' : 'coins'
    const bitcoin = paying.bitcoin
    const bound = bitcoin === undefined ? undefined : bitcoin.spends && bitcoin.from !== undefined && bitcoin.from === payment.from
    if (concern === 'coins' && bound !== true) continue
    lines.push({ payment, line: payment.late === true ? lateLine(payment, concern, bound) : waitingLine(payment, concern, bound) })
  }
  if (lines.length === 0) return NONE
  const shown = lines.slice(0, MAX_NAMED).map((each) => each.line)
  const rest = lines.length - shown.length
  return { lines: rest > 0 ? [...shown, `${String(rest)} more earlier payment${rest === 1 ? '' : 's'} that may still be mined ${rest === 1 ? 'is' : 'are'} not listed here.`] : shown, warns: true }
}
