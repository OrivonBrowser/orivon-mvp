// What a page asked for with `orivon.pay`, read once in main into the offer the sheet shows and the ask the planner reads. The wire shape was
// checked by the control channel; this is the meaning: the unit the browser lists, the chains it pays on, the address, which the active
// Crypto of the coin says can be paid, and the invoice, so nothing the sheet shows or a route pays came from a string nobody read. A refusal is a message for the log and for
// the page's `invalid`; it says nothing of the person.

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

export type Offer = { readonly ok: true, readonly offer: PayOffer, readonly ask: PaymentAsk } | { readonly ok: false, readonly message: string }

const refuse = (message: string): Offer => ({ ok: false, message })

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

/** Whether `to` is the Ethereum zero address, which nobody holds: named in words of its own, whatever a Crypto says of it. */
const isZeroAddress = (code: string, to: string): boolean => code === ETHEREUM_CODE && parseAddress(to)?.every((byte) => byte === 0) === true

/** The coin of the chain a payee is on, which its address is judged for: the asset a page names may be one no Crypto lists, which is no fault of the address. */
const coinOf = (code: string, chain: string | undefined): AssetRef => code === ETHEREUM_CODE ? ethereumAsset((chain ?? 'mainnet') as EthereumNetwork, NATIVE_SYMBOL) : BITCOIN_ASSET

/** Whole satoshis of an invoice's amount, or undefined when it names none or is not whole. */
function invoiceSats (invoice: Bolt11Invoice): bigint | undefined {
  return invoice.amountMsat === null || invoice.amountMsat % 1000n !== 0n ? undefined : invoice.amountMsat / 1000n
}

/**
 * Reads `request`, or says why not. The offer is exactly what was asked, normalised; the ask is what planning needs of it: an accept's amount
 * stated in its own asset, which a price in that asset or in USD for USDC states without a price feed (provisional: one USDC is one USD, and
 * every other fiat price waits for a price source, so such an accept gets no route). The Lightning accept joins only when the invoice agrees
 * with a price in BTC. An address the active Crypto of its coin refuses refuses the request; a way to be paid that no Crypto here can judge is left out, and the request is refused when none is left. A page's request is priced in the units above; main alone passes `units`, for the send the person made in the wallet page, which is priced in the asset it sends.
 */
export async function readOffer (request: PaymentRequest, now: number, judge: PayeeJudge, units: UnitTable = UNITS): Promise<Offer> {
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

  const accepts: OfferAccept[] = []
  const priced: PaymentAskAccept[] = []
  const unitAsset: AssetRef | undefined = named.asset
  const verdicts = new Map<number, Awaited<ReturnType<PayeeJudge>>>()
  await Promise.all(request.accepts.map(async (accept, index) => {
    // Only an address the loop below gets to is asked about: one of a chain the browser does not pay on is refused for that.
    if ((accept.code !== ETHEREUM_CODE && accept.code !== BITCOIN_CODE) || typeof assetOf(accept.code, accept.asset, accept.chain) === 'string') return
    verdicts.set(index, await judge(coinOf(accept.code, accept.chain), accept.to))
  }))
  let unjudged: string | undefined
  for (const [index, accept] of request.accepts.entries()) {
    if (accept.code !== ETHEREUM_CODE && accept.code !== BITCOIN_CODE) return refuse(`a code with no address form (${accept.code.slice(0, 32)})`)
    const asset = assetOf(accept.code, accept.asset, accept.chain)
    if (typeof asset === 'string') return refuse(asset)
    if (isZeroAddress(accept.code, accept.to)) return refuse('the zero address as a payee, where funds could not be taken back')
    const verdict = verdicts.get(index)
    if (verdict === 'refused') return refuse(outOfForm(accept.code))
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
    if (verdict !== 'payable') {
      unjudged ??= accept.code
      continue
    }
    accepts.push({ index, asset, to: accept.to, ...(lightning === undefined ? {} : { lightning }) })
    // Stated in its own asset when the price is in that asset, or a dollar price for a dollar coin.
    const sameAsUnit = unitAsset !== undefined && unitAsset.code === asset.code && unitAsset.asset === asset.asset
    const dollarCoin = unit === 'USD' && asset.code === ETHEREUM_CODE && asset.asset === 'USDC'
    if (sameAsUnit || dollarCoin) priced.push({ asset, amount: value })
    if (lapsesAt !== undefined) priced.push({ asset: LIGHTNING, amount: formatUnits(price.units, decimals), until: lapsesAt })
  }
  if (unjudged !== undefined && accepts.length === 0) return refuse(outOfForm(unjudged))
  const offer: PayOffer = {
    amount: { value, unit, decimals },
    accepts,
    ...(request.reference === undefined ? {} : { reference: request.reference }),
    ...(deadlineAt === undefined ? {} : { deadlineAt })
  }
  return { ok: true, offer, ask: { unit: { symbol: unit, decimals }, accepts: priced } }
}
