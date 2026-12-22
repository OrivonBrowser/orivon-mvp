// `page` of the Bitcoin Crypto for the door `webln`: one working method, `sendPayment`, which reads the invoice and hands the browser a payment order as the step `pay`, so the person
// confirms it on the payment sheet and the site's right to ask, the click and the private-window notice are those of `orivon.pay`. The page is answered the preimage, checked here
// against the invoice's payment hash, and every payment that ends unpaid is answered in one of a fixed set of words. `enable` asks nothing; every other method of the standard is
// `not supported`.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { Bolt11Error, decodeBolt11 } from '../../../../payments/bolt11.js'
import type { Bolt11Failure } from '../../../../payments/bolt11.js'
import { PageFailure, isStepFailed } from '../../integration/page-steps.js'
import type { Ending, PageError, PageRequest, Steps } from '../../integration/page-steps.js'

/** The code of every failure: `window.webln` has no codes of its own, and its page reads the words. */
export const WEBLN_ERROR = -32000
/** Every payment that ends unpaid before the person confirmed a route, whatever the sheet said to them. */
export const DENIED_WORDS = 'The payment was not made.'
/** A payment the person confirmed that did not complete: never which leg or asset failed. */
export const UNREACHABLE_WORDS = 'The payment did not complete.'
export const BUSY_WORDS = 'Another payment from this page is already waiting for an answer.'
export const NOT_SUPPORTED_WORDS = 'not supported'

/** The asset a Lightning payment is paid in, as the payments name it. */
export const LIGHTNING_ASSET = { code: 'LN_0_1', asset: 'BTC' } as const
/** The time a lockup is expected to take to confirm: an invoice that lapses before this has passed would be paid after it died. */
export const LOCKUP_SECONDS = 1800
export const MAX_INVOICE = 4096

export const WEBLN_DOOR_NAME = 'webln'

/** More bitcoin than will ever exist, in satoshis. */
const MAX_SATS = 2_100_000_000_000_000n
const SATS_PER_BTC = 100_000_000n

/** `regtest` only where a test build points its swap service at a loopback server. */
export type InvoiceNetworkName = 'mainnet' | 'regtest'

export type InvoiceCheck =
  | { readonly ok: true, readonly sats: bigint, readonly paymentHash: Uint8Array, readonly expiresAt: number }
  | { readonly ok: false, readonly message: string }

const REASON_WORDS: Readonly<Partial<Record<Bolt11Failure, string>>> = {
  p: 'This invoice has no payment hash.',
  s: 'This invoice has no payment secret.',
  signature: 'This invoice\'s signature does not verify.'
}

const refuse = (message: string): InvoiceCheck => ({ ok: false, message })

/** Whole satoshis written as BTC to eight places: `2100` is `0.00002100`. */
const btcOf = (sats: bigint): string => `${(sats / SATS_PER_BTC).toString()}.${(sats % SATS_PER_BTC).toString().padStart(8, '0')}`

/**
 * What a payment through a swap needs of an invoice, before the person is asked anything: a main-network invoice (a regtest one only where the swap service is a test build's) with an
 * amount in whole satoshis, that is still good for the time a lockup takes to confirm. The words name the problem and carry nothing the invoice said.
 */
export function checkInvoice (text: string, now: number, network: InvoiceNetworkName): InvoiceCheck {
  let invoice
  try {
    invoice = decodeBolt11(text)
  } catch (error) {
    return refuse(error instanceof Bolt11Error ? REASON_WORDS[error.reason] ?? 'This is not a valid BOLT 11 invoice.' : 'This is not a valid BOLT 11 invoice.')
  }
  if (invoice.network !== (network === 'regtest' ? 'regtest' : 'bitcoin')) return refuse('This invoice is for another network than Bitcoin\'s own.')
  if (invoice.amountMsat === null) return refuse('This invoice names no amount, so the payment could not be shown.')
  if (invoice.amountMsat % 1000n !== 0n) return refuse('This invoice asks for a part of a satoshi, which a Bitcoin payment through Boltz cannot carry.')
  const sats = invoice.amountMsat / 1000n
  if (sats > MAX_SATS) return refuse('This invoice asks for more bitcoin than exists.')
  if (invoice.expiresAt * 1000 <= now) return refuse('This invoice has expired.')
  if (invoice.expiresAt * 1000 <= now + LOCKUP_SECONDS * 1000) return refuse(`This invoice lapses in less than ${String(LOCKUP_SECONDS / 60)} minutes, before a Bitcoin payment through Boltz could confirm.`)
  return { ok: true, sats, paymentHash: invoice.paymentHash, expiresAt: invoice.expiresAt }
}

const failure = (message: string): PageFailure => new PageFailure({ code: WEBLN_ERROR, message })

export const WEBLN_INTERNAL: PageError = { code: WEBLN_ERROR, message: UNREACHABLE_WORDS }

export function weblnRefusal (error: unknown): PageError {
  if (isStepFailed(error)) {
    const words = error.code === 'denied' || error.code === 'closed' ? DENIED_WORDS : error.code === 'limit' ? BUSY_WORDS : error.code === 'unavailable' ? NOT_SUPPORTED_WORDS : UNREACHABLE_WORDS
    return { code: WEBLN_ERROR, message: words }
  }
  console.warn('[wallet] a WebLN request failed:', error)
  return WEBLN_INTERNAL
}

export interface WeblnDeps {
  readonly now: () => number
  readonly network: InvoiceNetworkName
}

async function sendPayment (steps: Steps, invoice: unknown, deps: WeblnDeps): Promise<Ending> {
  if (typeof invoice !== 'string' || invoice.length === 0 || invoice.length > MAX_INVOICE) throw failure('sendPayment needs a BOLT 11 payment request.')
  // The time the invoice is read against is kept with the request, so a later step reads the same answer.
  const read = await steps.read(async () => deps.now())
  const checked = checkInvoice(invoice, typeof read === 'number' ? read : deps.now(), deps.network)
  if (!checked.ok) throw failure(checked.message)
  const value = btcOf(checked.sats)
  const receipt = await steps.pay({
    unit: { symbol: 'BTC', decimals: 8 },
    accepts: [{ asset: LIGHTNING_ASSET, amount: value, to: invoice, lightning: invoice }],
    deadlineAt: checked.expiresAt * 1000
  })
  const preimage = typeof receipt === 'object' && receipt !== null ? (receipt as { preimage?: unknown }).preimage : undefined
  if (typeof preimage !== 'string' || !/^[0-9a-f]{64}$/.test(preimage) || bytesToHex(sha256(hexToBytes(preimage))) !== bytesToHex(checked.paymentHash)) {
    console.warn('[wallet] the receipt of a WebLN payment did not carry the preimage of the invoice')
    throw failure(UNREACHABLE_WORDS)
  }
  return { do: 'answer', value: { preimage } }
}

export async function weblnRequest (steps: Steps, request: PageRequest, deps: WeblnDeps): Promise<Ending> {
  if (request.method === 'sendPayment') return await sendPayment(steps, request.args[0], deps)
  if (request.method === 'enable') return { do: 'answer' }
  throw failure(NOT_SUPPORTED_WORDS)
}
