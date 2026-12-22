// The routes a payment integration says it offers, as its manifest writes them (`swap:ETH>USDC`), read into assets the planner knows: the coin of Ethereum,
// a pinned token or Bitcoin, on one network, and on the way out a Lightning invoice too. The person reads them at install and a facilitator's quote is held
// to them afterwards, so a route that is not declared is never offered.

import { BITCOIN_ASSET, readDirectAsset } from './assets.js'
import type { AssetRef, Mechanism } from './types.js'
import { MECHANISMS, sameAsset } from './types.js'

export interface DeclaredLeg {
  /** The route as the manifest wrote it. */
  readonly text: string
  readonly mechanism: Mechanism
  readonly from: AssetRef
  readonly to: AssetRef
}

/** Why a declared route cannot be offered here; each is a fixed word of this file. */
export type LegRefusal = 'form' | 'mechanism' | 'asset' | 'same'

const FORM = /^([a-z][a-z0-9-]{0,31}):([A-Za-z0-9]{1,12}(?:@[a-z]{1,12})?)>([A-Za-z0-9]{1,12}(?:@[a-z]{1,12})?)$/

const MECHANISM_WORDS: Readonly<Partial<Record<Mechanism, string>>> = { swap: 'swap', 'atomic-swap': 'atomic swap', bridge: 'bridge' }

const assetWords = (asset: AssetRef): string => asset.code === INVOICE.code ? 'a Lightning invoice' : sameAsset(asset, BITCOIN_ASSET) ? 'Bitcoin' : asset.asset

/** The mechanisms an integration may offer: the ones that move an asset into another without the browser holding anything between, a payment of an invoice, and a transfer, which the browser carries out itself. */
const OFFERED: readonly Mechanism[] = ['transfer', 'swap', 'atomic-swap', 'bridge', 'lightning']

/** An invoice, which only a `lightning` route ends in. */
const INVOICE: AssetRef = { code: 'LN_0_1', asset: 'BTC' }

const mainnet = (symbol: string): AssetRef => ({ code: 'ETH_0_1', asset: symbol })

/** The asset of a declared symbol: Bitcoin on the person's network, or the coin or a pinned token of Ethereum, on a test network only where `tests` says so. */
function assetOf (symbol: string, tests: boolean): AssetRef | undefined {
  if (symbol === BITCOIN_ASSET.asset) return BITCOIN_ASSET
  const ref = mainnet(symbol)
  const read = readDirectAsset(ref)
  return read === undefined || read.kind === 'bitcoin' || (read.test && !tests) ? undefined : ref
}

export type DeclaredLegRead = { readonly ok: true, readonly leg: DeclaredLeg } | { readonly ok: false, readonly reason: LegRefusal }

/** One route: `mechanism:FROM>TO`. FROM is the coin, a pinned token or Bitcoin; TO is one of those, or `LN` (an invoice), which only a `lightning` route ends in. A `transfer` ends in the asset it starts from, which may be one of a test network (`ETH@sepolia`); no other route does either. */
export function readDeclaredLeg (text: string): DeclaredLegRead {
  const parts = FORM.exec(text)
  const mechanism = parts?.[1]
  const from = parts?.[2]
  const to = parts?.[3]
  if (mechanism === undefined || from === undefined || to === undefined) return { ok: false, reason: 'form' }
  if (!MECHANISMS.includes(mechanism as Mechanism) || !OFFERED.includes(mechanism as Mechanism)) return { ok: false, reason: 'mechanism' }
  const invoice = to === 'LN'
  if ((mechanism === 'lightning') !== invoice) return { ok: false, reason: 'mechanism' }
  const transfer = mechanism === 'transfer'
  const start = assetOf(from, transfer)
  const end = invoice ? INVOICE : assetOf(to, transfer)
  if (start === undefined || end === undefined) return { ok: false, reason: 'asset' }
  if (transfer && !sameAsset(start, end)) return { ok: false, reason: 'mechanism' }
  if (!transfer && sameAsset(start, end)) return { ok: false, reason: 'same' }
  return { ok: true, leg: { text, mechanism: mechanism as Mechanism, from: start, to: end } }
}

/** Every route of a declaration, or the first one that cannot be offered. */
export function readDeclaredLegs (texts: readonly string[]): { readonly ok: true, readonly legs: readonly DeclaredLeg[] } | { readonly ok: false, readonly text: string, readonly reason: LegRefusal } {
  const legs: DeclaredLeg[] = []
  for (const text of texts) {
    const read = readDeclaredLeg(text)
    if (!read.ok) return { ok: false, text, reason: read.reason }
    legs.push(read.leg)
  }
  return { ok: true, legs }
}

/** The routes in the words the install prompt shows: `swap ETH to USDC`. */
export function describeDeclaredLeg (leg: DeclaredLeg): string {
  if (leg.mechanism === 'transfer') {
    const [symbol, network] = leg.from.asset.split('@')
    return `send ${leg.from.code === BITCOIN_ASSET.code ? 'Bitcoin' : symbol ?? leg.from.asset}${network === undefined ? '' : ` on the ${network} test network`}`
  }
  if (leg.to.code === INVOICE.code) return `pay ${assetWords(leg.to)} from ${assetWords(leg.from)}`
  return `${MECHANISM_WORDS[leg.mechanism] ?? leg.mechanism} ${assetWords(leg.from)} to ${assetWords(leg.to)}`
}

/** Whether a declared route covers the pair and the mechanism a quote names. */
export function covers (legs: readonly DeclaredLeg[], mechanism: string, from: AssetRef, to: AssetRef): boolean {
  return legs.some((leg) => leg.mechanism === mechanism && sameAsset(leg.from, from) && sameAsset(leg.to, to))
}

/** Whether a declaration offers any route between the two assets, whatever the mechanism. */
export function servesPair (legs: readonly DeclaredLeg[], from: AssetRef, to: AssetRef): boolean {
  return legs.some((leg) => sameAsset(leg.from, from) && sameAsset(leg.to, to))
}
