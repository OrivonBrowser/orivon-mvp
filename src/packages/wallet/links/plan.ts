// What a `bitcoin:` link asks, decided from the link alone: a payment request for the payment sheet (the amount, the address on the chain
// and, when the link carries one the sheet can pay, its Lightning invoice), or why this wallet cannot. The grammar is `bip321.ts`'s; nothing
// here reads a link again. Every sentence the person is told about a link is in this file, so the words are read in one place. Pure.
import type { PaymentRequest } from '../../../contracts/index.js'
import { Bolt11Error, decodeBolt11 } from '../../../payments/bolt11.js'
import { formatUnits } from '../../../payments/units.js'
import { clipDrawn, LINE_BREAKS } from '../../../standards/decoders/hidden-characters.js'
import type { BitcoinUri } from './bip321.js'

export const NO_ROUTE_WORDS = 'This link asks to be paid in a way Orivon cannot pay yet.'
export const NO_AMOUNT_WORDS = 'This link does not say how much to send, and Orivon cannot ask for an amount yet.'
export const NOT_MAINNET_WORDS = 'This link is for a Bitcoin test network, and Orivon pays on the main Bitcoin network only. Nothing was sent.'

export type LinkPlan =
  | { readonly kind: 'pay', readonly request: PaymentRequest }
  | { readonly kind: 'say', readonly words: string }

/** The label and the message of a link as one line, or undefined when it has neither. */
function saysOf (link: BitcoinUri): string | undefined {
  const parts = [link.label, link.message].filter((part): part is string => part !== undefined && part !== '')
  return parts.length === 0 ? undefined : parts.join(': ')
}

/**
 * The on-chain address a link names: its path, else the first segwit address a `bc=` or `tb=` parameter gives. A link with
 * several instructions is paid by the first this wallet can pay, and the on-chain one is.
 */
function addressOf (link: BitcoinUri): string | undefined {
  return link.address ?? link.segwit[0]
}

/** What the sheet may pay of an invoice: the satoshis it asks, when the text reads as an invoice on the main network that has not expired and names a whole amount. */
function payableSats (text: string, now: number): bigint | undefined {
  try {
    const invoice = decodeBolt11(text)
    const sats = invoice.amountMsat === null || invoice.amountMsat % 1000n !== 0n ? 0n : invoice.amountMsat / 1000n
    return invoice.network === 'bitcoin' && invoice.expiresAt * 1000 > now && sats > 0n ? sats : undefined
  } catch (error) {
    if (error instanceof Bolt11Error) return undefined
    throw error
  }
}

/** The longest reference a request may carry, the cut mark included; the link's own words are cut to it as they are drawn, never in the middle of a character or a spelling. */
const MAX_SAYS = 120
const CUT_MARK = '...'
/**
 * The link's words as a reference: a line break or a tab is a space and a hidden character is spelled in plain ASCII, so the request reads as it
 * will be shown. Words that do not fit end in a cut mark, so a sheet never shows the start of a message as if it were the whole.
 */
function referenceOf (text: string): string {
  const flat = text.replace(LINE_BREAKS, ' ')
  const whole = clipDrawn(flat, MAX_SAYS)
  return whole.cut ? `${clipDrawn(flat, MAX_SAYS - CUT_MARK.length).text}${CUT_MARK}` : whole.text
}

/**
 * The request a link makes. The Lightning invoice joins the on-chain instruction only when it reads as an invoice on the main network that
 * has not expired, asks a whole amount and asks what the link's `amount=` says when it says one; otherwise it is dropped and the chain is
 * kept. A BOLT 12 offer never joins: it asks for a payment no invoice states. Without an `amount=`, the amount is the invoice's.
 */
export function planOf (link: BitcoinUri, now: number): LinkPlan {
  const address = addressOf(link)
  if (address === undefined) return { kind: 'say', words: NO_ROUTE_WORDS }
  if (link.network !== undefined && link.network !== 'mainnet') return { kind: 'say', words: NOT_MAINNET_WORDS }
  const stated = link.amountSats !== undefined && link.amountSats > 0 ? BigInt(link.amountSats) : undefined
  const asked = link.lightning === undefined ? undefined : payableSats(link.lightning, now)
  const lightning = asked !== undefined && (stated === undefined || stated === asked) ? link.lightning : undefined
  const value = stated === undefined ? lightning === undefined ? undefined : formatUnits(asked as bigint, 8) : link.amount
  if (value === undefined) return { kind: 'say', words: NO_AMOUNT_WORDS }
  const says = saysOf(link)
  return {
    kind: 'pay',
    request: {
      amount: { value, unit: 'BTC' },
      accepts: [{ code: 'BTC_0_1', to: address, ...(lightning === undefined ? {} : { lightning }) }],
      ...(says === undefined ? {} : { reference: referenceOf(says) })
    }
  }
}
