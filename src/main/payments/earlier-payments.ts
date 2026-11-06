// What the payment sheet says of the earlier payments that may still arrive (`./pending-payments.ts`): the ones to the same payee or for the same site, whatever pays
// the new payment, and the ones the new payment is built on. Words only: Orivon builds a Bitcoin payment on the coins of a send it holds (`./executors/unresolved-sends.ts`),
// and cannot bind coins it does not hold, so a payment paid from other funds is told it could arrive beside the earlier one. The person decides; nothing here refuses.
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

const site = (origin: string): string => origin.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
const shortened = (value: string): string => value.length <= 24 ? value : `${value.slice(0, 12)}...${value.slice(-8)}`
const named = (payment: PendingPayment): string => `${payment.amount} ${payment.unit} for ${site(payment.origin)}, to ${shortened(payment.payee)}`

function lineOf (payment: PendingPayment, same: boolean, bound: boolean | undefined): string {
  if (!same) return `This payment is built on the coins of an earlier payment (${named(payment)}) that the network has not shown. Only one of the two can be mined: if this one is, that payment never arrives.`
  const earlier = `An earlier payment (${named(payment)}) was sent and the network has not shown it, so it may still arrive.`
  if (bound === true) return `${earlier} This payment is built on the same coins, so only one of the two can be mined and you cannot pay twice. If that cannot be done, the payment is not made.`
  if (bound === false) return `${earlier} This payment is not built on the same coins, so both could be mined and you would pay twice.`
  return `${earlier} A payment now could be mined beside it.`
}

/**
 * The sentences for the earlier payments that matter to `paying`. A payment is named when it paid one of the page's addresses or was made for the same site, whichever
 * Account or asset pays now, and when the new payment is a Bitcoin payment from the address that sent it, whoever it was for.
 */
export function earlierPayments (pending: readonly PendingPayment[], paying: PayingNow): EarlierPayments {
  const lines: Array<{ readonly payment: PendingPayment, readonly line: string }> = []
  for (const payment of pending) {
    const same = payment.origin === paying.origin || paying.addresses.includes(payment.payee)
    const bitcoin = paying.bitcoin
    const bound = bitcoin === undefined ? undefined : bitcoin.spends && bitcoin.from !== undefined && bitcoin.from === payment.from
    if (!same && bound !== true) continue
    lines.push({ payment, line: lineOf(payment, same, bound) })
  }
  if (lines.length === 0) return NONE
  const shown = lines.slice(0, MAX_NAMED).map((each) => each.line)
  const rest = lines.length - shown.length
  return { lines: rest > 0 ? [...shown, `${String(rest)} more earlier payment${rest === 1 ? '' : 's'} that the network has not shown ${rest === 1 ? 'is' : 'are'} not listed here.`] : shown, warns: true }
}
