// `window.webln`'s one payment method, answered as a payment: `sendPayment` decodes the invoice here, builds the ask from the invoice's own
// amount, and enters the gate a page's `orivon.pay` passes (`pay-request.ts`) through its internal entry, so the site's right to ask, the
// person's click, one sheet per tab and the private-window notice are the same as for `orivon.pay`. The route is a Lightning payment through
// the Boltz leg; the page is answered the preimage, checked against the invoice's payment hash, and every payment that ends unpaid is
// answered in one of two fixed sets of words. Tied to Electron through what it is given.
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import type { CompatReply, WeblnRequest } from '../../broker/transport/compat-validation.js'
import type { WeblnHandler } from '../../broker/transport/control-ctx.js'
import { Bolt11Error, decodeBolt11 } from '../../payments/lightning/bolt11.js'
import type { Bolt11Failure } from '../../payments/lightning/bolt11.js'
import { LIGHTNING, LOCKUP_CONFIRMATION_SECONDS } from '../../payments/facilitators/boltz.js'
import type { BoltzNetwork } from '../../payments/facilitators/boltz.js'
import type { PaymentAsk } from '../../payments/types.js'
import type { PayOffer } from './pay-offer.js'
import { MAX_RECORDS_PER_ORIGIN } from './pay-records.js'
import type { PayRequests } from './pay-request.js'

/** The code of every failure reply: `window.webln` has no codes of its own, and its page reads the words. */
export const WEBLN_ERROR = -32000
/** Every payment that ends unpaid before the person confirmed a route, whatever the sheet said to them. */
export const DENIED_WORDS = 'The payment was not made.'
/** A payment the person confirmed that did not complete: never which leg or asset failed. */
export const UNREACHABLE_WORDS = 'The payment did not complete.'
export const BUSY_WORDS = 'Another payment from this page is already waiting for an answer.'
export const NOT_SUPPORTED_WORDS = 'not supported'

/** More bitcoin than will ever exist, in satoshis. */
const MAX_SATS = 2_100_000_000_000_000n
const SATS_PER_BTC = 100_000_000n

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
 * What a payment through Boltz needs of an invoice, before the person is asked anything: a main-network invoice (a regtest one only where the
 * Boltz node is a test build's) with an amount in whole satoshis, that is still good for the time a lockup takes to confirm (the facilitator
 * holds the same line again at Pay). The words name the problem and carry nothing the invoice said.
 */
export function checkInvoice (text: string, now: number, network: BoltzNetwork): InvoiceCheck {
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
  if (invoice.expiresAt * 1000 <= now + LOCKUP_CONFIRMATION_SECONDS * 1000) return refuse(`This invoice lapses in less than ${String(LOCKUP_CONFIRMATION_SECONDS / 60)} minutes, before a Bitcoin payment through Boltz could confirm.`)
  return { ok: true, sats, paymentHash: invoice.paymentHash, expiresAt: invoice.expiresAt }
}

export interface WeblnCompatDeps {
  readonly requests: Pick<PayRequests, 'beginInternal' | 'status'>
  readonly now: () => number
  /** `regtest` only while a test build points Boltz at a loopback server, as for the Boltz facilitator. */
  readonly network: BoltzNetwork
  readonly log?: ((message: string) => void) | undefined
}

const failure = (message: string): CompatReply => ({ ok: false, code: WEBLN_ERROR, message })

interface KeptPayment { readonly hash: Uint8Array, read: boolean }

export function createWeblnCompat (deps: WeblnCompatDeps): WeblnHandler {
  const log = deps.log ?? ((message: string) => { console.warn(message) })
  /**
   * The payment hash of each payment a page started, by origin and then id: what its preimage is checked against. A page reads each payment
   * to its end, so the bound is on a page that never does: one origin keeps at most as many as the registry keeps records for it, and a
   * site that overflows loses only its own entries, never another site's payment in flight.
   */
  const kept = new Map<string, Map<string, KeptPayment>>()

  /** Makes room in one origin's payments: one already read to its end goes first, and only then its oldest, so a retried read of an ended payment answers again. */
  function evict (own: Map<string, KeptPayment>): void {
    for (const [id, entry] of own) {
      if (entry.read) { own.delete(id); return }
    }
    own.delete(own.keys().next().value as string)
  }

  function keep (origin: string, id: string, hash: Uint8Array): void {
    let own = kept.get(origin)
    if (own === undefined) { own = new Map(); kept.set(origin, own) }
    if (own.size >= MAX_RECORDS_PER_ORIGIN) evict(own)
    own.set(id, { hash, read: false })
  }

  async function sendPayment (origin: string, invoice: string, tools: Parameters<WeblnHandler>[2]): Promise<CompatReply> {
    const checked = checkInvoice(invoice, deps.now(), deps.network)
    if (!checked.ok) return failure(checked.message)
    const value = btcOf(checked.sats)
    const offer: PayOffer = { amount: { value, unit: 'BTC', decimals: 8 }, accepts: [{ index: 0, asset: LIGHTNING, to: invoice, lightning: invoice }], deadlineAt: checked.expiresAt * 1000 }
    const ask: PaymentAsk = { unit: { symbol: 'BTC', decimals: 8 }, accepts: [{ asset: LIGHTNING, amount: value }] }
    try {
      const begun = await deps.requests.beginInternal({
        origin,
        sender: tools.caller.contents?.() ?? tools.caller.id,
        offer,
        ask,
        stillOn: () => tools.caller.stillOn(origin),
        grant: tools.payGrant,
        abandoned: tools.abandoned
      })
      keep(origin, begun.id, checked.paymentHash)
      return { ok: true, result: { id: begun.id } }
    } catch (error) {
      const code = (error as { code?: unknown }).code
      if (code === 'denied' || code === 'closed') return failure(DENIED_WORDS)
      if (code === 'limit') return failure(BUSY_WORDS)
      if (code === 'unavailable') return failure(NOT_SUPPORTED_WORDS)
      log(`[pay] a WebLN payment for ${origin} could not be started: ${error instanceof Error ? error.message : String(error)}`)
      return failure(UNREACHABLE_WORDS)
    }
  }

  async function status (origin: string, id: string, since: 'asking' | 'paying' | undefined, tools: Parameters<WeblnHandler>[2]): Promise<CompatReply> {
    const entry = kept.get(origin)?.get(id)
    // An id this page did not start, or another site's, reads as a payment that ended unpaid: one answer for all of them.
    if (entry === undefined) return failure(DENIED_WORDS)
    const hash = entry.hash
    const answer = await deps.requests.status({ origin, id, ...(since === undefined ? {} : { since }), abandoned: tools.abandoned })
    if (answer.status === 'asking' || answer.status === 'paying') return { ok: true, result: { status: answer.status } }
    entry.read = true
    if (answer.status === 'denied') return failure(DENIED_WORDS)
    const preimage = answer.status === 'paid' ? answer.receipt?.preimage : undefined
    if (preimage === undefined || !/^[0-9a-f]{64}$/.test(preimage) || bytesToHex(sha256(hexToBytes(preimage))) !== bytesToHex(hash)) {
      if (answer.status === 'paid') log(`[pay] the receipt of a WebLN payment for ${origin} did not carry the preimage of the invoice`)
      return failure(UNREACHABLE_WORDS)
    }
    return { ok: true, result: { preimage } }
  }

  return async (origin: string, request: WeblnRequest, tools) => {
    try {
      return request.method === 'sendPayment'
        ? await sendPayment(origin, request.params.invoice, tools)
        : await status(origin, request.params.id, request.params.since, tools)
    } catch (error) {
      // A limit on waiting polls is main's, not the payment's end: the page asks again.
      if (tools.abandoned.aborted || (error as { code?: unknown }).code === 'limit') throw error
      log(`[pay] a WebLN request for ${origin} failed: ${error instanceof Error ? error.message : String(error)}`)
      return failure(UNREACHABLE_WORDS)
    }
  }
}
