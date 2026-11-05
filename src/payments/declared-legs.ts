// The routes a payment integration says it offers, as its manifest writes them (`swap:ETH>USDC`), read into assets this build can
// carry out: the coin of Ethereum or a pinned token on the way in, a pinned token on the way out, on one network. The person reads
// them at install and a facilitator's quote is held to them afterwards, so a route that is not declared is never offered.

import { readDirectAsset } from './assets.js'
import type { DirectAsset } from './assets.js'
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

const FORM = /^([a-z][a-z0-9-]{0,31}):([A-Za-z0-9]{1,12})>([A-Za-z0-9]{1,12})$/

const MECHANISM_WORDS: Readonly<Partial<Record<Mechanism, string>>> = { swap: 'swap', 'atomic-swap': 'atomic swap', bridge: 'bridge' }

/** The mechanisms a third party may offer: the ones that move an asset into another without the browser holding anything between. */
const OFFERED: readonly Mechanism[] = ['swap', 'atomic-swap', 'bridge']

const mainnet = (symbol: string): AssetRef => ({ code: 'ETH_0_1', asset: symbol })

/** The asset of a declared symbol when it is a coin or pinned token of mainnet this build can sign for or verify. */
function assetOf (symbol: string): { readonly ref: AssetRef, readonly read: DirectAsset } | undefined {
  const ref = mainnet(symbol)
  const read = readDirectAsset(ref)
  return read === undefined || read.kind === 'bitcoin' || read.network !== 'mainnet' ? undefined : { ref, read }
}

export type DeclaredLegRead = { readonly ok: true, readonly leg: DeclaredLeg } | { readonly ok: false, readonly reason: LegRefusal }

/**
 * One route: `mechanism:FROM>TO`. The way in is Ether or a pinned token (what the Account can sign a transaction for); the way out is a
 * pinned token, because that is what the browser can see arrive at the destination in a receipt.
 */
export function readDeclaredLeg (text: string): DeclaredLegRead {
  const parts = FORM.exec(text)
  const mechanism = parts?.[1]
  const from = parts?.[2]
  const to = parts?.[3]
  if (mechanism === undefined || from === undefined || to === undefined) return { ok: false, reason: 'form' }
  if (!MECHANISMS.includes(mechanism as Mechanism) || !OFFERED.includes(mechanism as Mechanism)) return { ok: false, reason: 'mechanism' }
  const start = assetOf(from)
  const end = assetOf(to)
  if (start === undefined || end === undefined || end.read.kind !== 'token') return { ok: false, reason: 'asset' }
  if (sameAsset(start.ref, end.ref)) return { ok: false, reason: 'same' }
  return { ok: true, leg: { text, mechanism: mechanism as Mechanism, from: start.ref, to: end.ref } }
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
  return `${MECHANISM_WORDS[leg.mechanism] ?? leg.mechanism} ${leg.from.asset} to ${leg.to.asset}`
}

/** Whether a declared route covers the pair and the mechanism a quote names. */
export function covers (legs: readonly DeclaredLeg[], mechanism: string, from: AssetRef, to: AssetRef): boolean {
  return legs.some((leg) => leg.mechanism === mechanism && sameAsset(leg.from, from) && sameAsset(leg.to, to))
}

/** Whether a declaration offers any route between the two assets, whatever the mechanism. */
export function servesPair (legs: readonly DeclaredLeg[], from: AssetRef, to: AssetRef): boolean {
  return legs.some((leg) => sameAsset(leg.from, from) && sameAsset(leg.to, to))
}
