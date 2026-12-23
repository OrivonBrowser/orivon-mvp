// What a page asked for with `orivon.pay`, read once in main into the offer the sheet shows and the ask the planner reads. The wire shape was
// checked by the control channel; this is the meaning: the unit the browser lists, the chains it pays on, the address and the invoice, so
// nothing the sheet shows or a route pays came from a string nobody read. The reading has two halves. The browser's own asks nobody and
// says nothing of the person, so a page is told what it refuses. Whether an address is one of its coin is the active Crypto's to say,
// which a private window does not ask: a page is never told what came of that.

import type { PaymentRequest } from '../../contracts/index.js'
import { PAY_LIMITS } from '../../contracts/index.js'
import { hasHidden, VARIATION_SELECTORS } from '../../standards/decoders/hidden-characters.js'
import { parseAddress } from '../../trust/evm-address.js'
import { LIGHTNING, BITCOIN_ASSET, ETHEREUM_CODE, ethereumAsset, ETHEREUM_NETWORKS, BITCOIN_CODE, NATIVE_SYMBOL } from '../../payments/assets.js'
import type { EthereumNetwork } from '../../payments/assets.js'
import { Bolt11Error, decodeBolt11 } from '../../payments/bolt11.js'
import type { Bolt11Invoice } from '../../payments/bolt11.js'
import { formatUnits, parseUnits } from '../../payments/units.js'
import type { AssetRef, PayeeJudge, PaymentAsk, PaymentAskAccept } from '../../payments/types.js'

/** The units a request may be priced in, each with the decimals a value of it may carry and the asset a price in it states. */
export type UnitTable = Readonly<Record<string, { readonly decimals: number, readonly asset: AssetRef | undefined }>>

/** The units a page may price a request in: the currencies and assets the browser lists. */
const UNITS = {
  USD: { decimals: 2, asset: undefined },
  EUR: { decimals: 2, asset: undefined },
  BTC: { decimals: 8, asset: BITCOIN_ASSET },
  ETH: { decimals: 18, asset: ethereumAsset('mainnet', NATIVE_SYMBOL) },
  USDC: { decimals: 6, asset: ethereumAsset('mainnet', 'USDC') }
} as const satisfies UnitTable

/** The decimals the browser counts `unit` in, or undefined for a unit it does not list. */
export const listedDecimalsOf = (unit: string): number | undefined => Object.hasOwn(UNITS, unit) ? UNITS[unit as keyof typeof UNITS].decimals : undefined

const SYMBOL = /^[A-Za-z0-9]{1,12}$/
const DEADLINE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?Z$/
const MAX_REFERENCE = 120
const PRESENTATION = new RegExp(`[${VARIATION_SELECTORS}]`, 'gu')

/** One way to be paid, as read. `asset` is the planner's spelling (`USDC`, `USDC@sepolia`, `BTC`). */
export interface OfferAccept {
  /** The index in the request's `accepts`, which a receipt names. */
  readonly index: number
  readonly asset: AssetRef
  /** The payee's address as the page wrote it, which the active Crypto of the coin says can be paid. */
  readonly to: string
  /** The invoice that is this same payment by Lightning, when it decoded, is on the main network, carries an amount, has not expired and agrees with the price. */
  readonly lightning?: string
}

export interface PayOffer {
  readonly amount: { readonly value: string, readonly unit: string, readonly decimals: number }
  readonly accepts: readonly OfferAccept[]
  readonly reference?: string
  /** Milliseconds since the epoch. */
  readonly deadlineAt?: number
  /** The integration that read the amount out of a link, or out of what a page asked its coin support, set by main alone: no parameter of the link is held to say which of its numbers is the amount, so the sheet draws the amount as that integration's reading. */
  readonly amountBy?: string
}

/** Why a request has no offer: the browser cannot read it, a Crypto refused an address of it, or nobody could say of any that it can be paid. The message is for the log. */
export interface NoOffer { readonly ok: false, readonly why: 'unreadable' | 'refused' | 'unjudged', readonly message: string }
export type Offer = { readonly ok: true, readonly offer: PayOffer, readonly ask: PaymentAsk } | NoOffer

/** A request as the browser reads it by itself: every way to be paid it names, each with what planning needs of it, whoever they pay. */
export interface ReadRequest {
  readonly ok: true
  readonly terms: Omit<PayOffer, 'accepts' | 'amountBy'>
  readonly ways: readonly { readonly accept: OfferAccept, readonly priced: readonly PaymentAskAccept[] }[]
}

const no = (why: NoOffer['why'], message: string): NoOffer => ({ ok: false, why, message })
const refuse = (message: string): NoOffer => no('unreadable', message)

/** The asset a request names for one accept, or why it names none. */
function assetOf (code: string, asset: string | undefined, chain: string | undefined): AssetRef | string {
  if (code === BITCOIN_CODE) {
    if (asset !== undefined && asset !== BITCOIN_ASSET.asset) return 'Bitcoin has one coin'
    if (chain !== undefined && chain !== 'mainnet') return 'Bitcoin is paid on its main network only'
    return BITCOIN_ASSET
  }
  const network = chain ?? 'mainnet'
  if (!Object.hasOwn(ETHEREUM_NETWORKS, network)) return 'an Ethereum network the browser does not list'
  if (asset !== undefined && !SYMBOL.test(asset)) return 'an asset symbol of letters and digits'
  return ethereumAsset(network as EthereumNetwork, asset ?? NATIVE_SYMBOL)
}

const outOfForm = (code: string): string => `an address that is not in the form of ${code}`

/** The coin of the chain a payee is on, which its address is judged for: the asset a page names may be one no Crypto lists, which is no fault of the address. */
const coinOf = ({ code, asset }: AssetRef): AssetRef => ({ code, asset: code === BITCOIN_CODE ? asset : asset.replace(/^[^@]*/, NATIVE_SYMBOL) })

/** Whole satoshis of an invoice's amount, or undefined when it names none or is not whole. */
function invoiceSats (invoice: Bolt11Invoice): bigint | undefined {
  return invoice.amountMsat === null || invoice.amountMsat % 1000n !== 0n ? undefined : invoice.amountMsat / 1000n
}

/**
 * Reads `request` as far as the browser can by itself, or says why not. What is read is exactly what was asked, normalised; the ask is what planning needs of it: an accept's amount
 * stated in its own asset, which a price in that asset or in USD for USDC states without a price feed (provisional: one USDC is one USD, and
 * every other fiat price waits for a price source, so such an accept gets no route). The Lightning accept joins only when the invoice agrees
 * with a price in BTC. An address whose form the browser knows is held to it, as a transfer's is. A page's request is priced in the units above; main alone passes `units`, for the send the person made in the wallet page, which is priced in the asset it sends.
 */
export function readRequest (request: PaymentRequest, now: number, units: UnitTable = UNITS): ReadRequest | NoOffer {
  const { value, unit } = request.amount
  const named = Object.hasOwn(units, unit) ? units[unit] : undefined
  if (named === undefined) return refuse('a unit the browser does not list')
  const { decimals } = named
  const price = parseUnits(value, decimals)
  if (!price.ok) return refuse(`an amount that is not a positive decimal of at most ${decimals} places (${price.reason})`)
  if (request.accepts.length < 1 || request.accepts.length > PAY_LIMITS.accepts) return refuse(`between 1 and ${PAY_LIMITS.accepts} ways to be paid`)
  let deadlineAt: number | undefined
  if (request.deadline !== undefined) {
    deadlineAt = DEADLINE.test(request.deadline) ? Date.parse(request.deadline) : Number.NaN
    if (!Number.isFinite(deadlineAt)) return refuse('a deadline that is not an ISO 8601 time in UTC')
  }
  if (request.reference !== undefined && (request.reference.length > MAX_REFERENCE || hasHidden(request.reference.replace(PRESENTATION, '')))) return refuse('a reference that is long or holds a character that draws as nothing or as a blank')

  const ways: Array<ReadRequest['ways'][number]> = []
  const unitAsset: AssetRef | undefined = named.asset
  for (const [index, accept] of request.accepts.entries()) {
    if (accept.code !== ETHEREUM_CODE && accept.code !== BITCOIN_CODE) return refuse(`a code with no address form (${accept.code.slice(0, 32)})`)
    const asset = assetOf(accept.code, accept.asset, accept.chain)
    if (typeof asset === 'string') return refuse(asset)
    const account = accept.code === ETHEREUM_CODE ? parseAddress(accept.to) : undefined
    if (account === null) return refuse(outOfForm(accept.code))
    // Named in words of its own, whatever a Crypto says of it: nobody holds it.
    if (account?.every((byte) => byte === 0) === true) return refuse('the zero address as a payee, where funds could not be taken back')
    if (accept.lightning !== undefined && accept.code !== BITCOIN_CODE) return refuse('a Lightning invoice on a code that is not Bitcoin')
    let lightning: string | undefined
    let lapsesAt: number | undefined
    if (accept.lightning !== undefined) {
      let invoice: Bolt11Invoice
      try { invoice = decodeBolt11(accept.lightning) } catch (error) { return refuse(error instanceof Bolt11Error ? 'an invoice that is not a BOLT 11 invoice' : 'an invoice that could not be read') }
      const sats = invoiceSats(invoice)
      const agrees = sats !== undefined && unit === 'BTC' && invoice.network === 'bitcoin' && invoice.expiresAt * 1000 > now && sats === price.units
      if (agrees) { lightning = accept.lightning; lapsesAt = invoice.expiresAt * 1000 }
    }
    const priced: PaymentAskAccept[] = []
    // Stated in its own asset when the price is in that asset, or a dollar price for a dollar coin.
    const sameAsUnit = unitAsset !== undefined && unitAsset.code === asset.code && unitAsset.asset === asset.asset
    const dollarCoin = unit === 'USD' && asset.code === ETHEREUM_CODE && asset.asset === 'USDC'
    if (sameAsUnit || dollarCoin) priced.push({ asset, amount: value })
    if (lapsesAt !== undefined) priced.push({ asset: LIGHTNING, amount: formatUnits(price.units, decimals), until: lapsesAt })
    ways.push({ accept: { index, asset, to: accept.to, ...(lightning === undefined ? {} : { lightning }) }, priced })
  }
  return { ok: true, terms: { amount: { value, unit, decimals }, ...(request.reference === undefined ? {} : { reference: request.reference }), ...(deadlineAt === undefined ? {} : { deadlineAt }) }, ways }
}

/**
 * What a request offers once its payees are judged. An address the active Crypto of its coin refuses refuses the request; a way to be paid that no Crypto here can judge is left out, and nothing is
 * offered when none is left, which says nothing of the addresses.
 */
export async function judgeOffer ({ terms, ways }: ReadRequest, judge: PayeeJudge): Promise<Offer> {
  const verdicts = await Promise.all(ways.map(async ({ accept }) => await judge(coinOf(accept.asset), accept.to)))
  const refused = ways.find((_, at) => verdicts[at] === 'refused')
  if (refused !== undefined) return no('refused', outOfForm(refused.accept.asset.code))
  const payable = ways.filter((_, at) => verdicts[at] === 'payable')
  if (payable.length === 0) return no('unjudged', `an address that no Crypto of ${ways.map(({ accept }) => accept.asset.code).join(' or ')} said anything of`)
  return { ok: true, offer: { ...terms, accepts: payable.map(({ accept }) => accept) }, ask: { unit: { symbol: terms.amount.unit, decimals: terms.amount.decimals }, accepts: payable.flatMap(({ priced }) => priced) } }
}

/** Both halves at once, for a request main reads for itself and tells no page of. */
export async function readOffer (request: PaymentRequest, now: number, judge: PayeeJudge, units: UnitTable = UNITS): Promise<Offer> {
  const read = readRequest(request, now, units)
  return read.ok ? await judgeOffer(read, judge) : read
}
