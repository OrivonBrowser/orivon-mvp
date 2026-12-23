// What the network charges the legs of a route that are paid from the person's holding, and whether the holding covers it. Gas is an amount of the coin of its chain, which the holding covers or does
// not. A coin whose payment is made of what its addresses hold is asked of its Crypto instead: the most one payment can carry from there (`Reach`), which the planner compares with what the leg takes.

import { btcFeeOf, btcPricedRate, withLaterLegMargin } from './fees.js'
import type { AssetRef, Holding, Leg, LegFee, NetworkCost, Reach } from './types.js'
import { assetKey, sameAsset } from './types.js'

/** The bytes of the output that carries a memo of `bytes` bytes: its value, the length of its script, the opcode and the push. */
const memoOutputBytes = (bytes: number): number => 8 + 1 + (bytes <= 75 ? 2 : 3) + bytes

/** Satoshis for a deposit at `rate` satoshis per virtual byte: of the size a payment is allowed for (`btcFeeOf`), and the output of the memo of `dataBytes` bytes it carries. */
export const depositFeeOf = (rate: number, dataBytes?: number): bigint =>
  btcFeeOf(rate) + BigInt(btcPricedRate(rate)) * BigInt(dataBytes === undefined ? 0 : memoOutputBytes(dataBytes))

/** What the network charges for a leg, as the fee a person reads: the most its gas can cost, or what its deposit costs, in the coin `spent` that it sends. */
export const networkFeeOf = (cost: NetworkCost, spent: AssetRef): LegFee =>
  cost.kind === 'gas' ? { asset: cost.asset, amount: cost.amount } : { asset: spent, amount: depositFeeOf(cost.rate, cost.dataBytes) }

/**
 * `short`: the holding does not cover the first leg's input. `fee`: it covers the input and not the network fee of the route's legs, in `feeAsset`. `unread`: what a payment can carry was not
 * answered, so nothing is known of its fee.
 */
export type Funding =
  | { readonly kind: 'funded' }
  | { readonly kind: 'short' }
  | { readonly kind: 'fee', readonly feeAsset: AssetRef }
  | { readonly kind: 'unread' }

const FUNDED: Funding = { kind: 'funded' }
const SHORT: Funding = { kind: 'short' }
const UNREAD: Funding = { kind: 'unread' }

/** One question a plan puts, however many of its routes put it. */
export const reachKey = (asked: Reach): string => [assetKey(asked.asset), asked.rate, asked.memoBytes ?? '', asked.arriving ?? ''].join('|')

const heldIn = (holdings: readonly Holding[], asset: AssetRef): Holding | undefined => holdings.find((holding) => sameAsset(holding.asset, asset))

/**
 * What is asked of the coin of a leg that states no gas: a first leg is paid from what is held now, and a later one from that and the coin the leg before it delivers, which is at least its input.
 * Undefined for a holding of none: the network fee of the leg then has nothing to come out of.
 */
function reachOf (leg: Leg, at: number, holdings: readonly Holding[]): Reach | undefined {
  const { network: cost } = leg
  const sources = heldIn(holdings, leg.from)?.sources
  if (cost?.kind !== 'bitcoin' || sources === undefined) return undefined
  return { asset: leg.from, sources, rate: cost.rate, ...(cost.dataBytes === undefined ? {} : { memoBytes: cost.dataBytes }), ...(at === 0 ? {} : { arriving: leg.input }) }
}

/** Every question a plan of `routes` must have answered before `fundingOf` can judge them, each once. A route the holding does not start is asked nothing of. */
export function reachesOf (routes: readonly (readonly Leg[])[], holdings: readonly Holding[]): ReadonlyMap<string, Reach> {
  const asked = new Map<string, Reach>()
  for (const legs of routes) {
    const [head] = legs
    if (head === undefined || (heldIn(holdings, head.from)?.balance ?? 0n) < head.input) continue
    for (const [at, leg] of legs.entries()) {
      const reach = reachOf(leg, at, holdings)
      if (reach !== undefined) asked.set(reachKey(reach), reach)
    }
  }
  return asked
}

/**
 * Whether what the person holds pays for a route, the first leg of which leaves from the holding: that leg's input, and the network fee each leg states in the asset it is
 * paid in. The gas of a later leg is paid from the person's own holding of its asset, since what an earlier leg delivers is exactly the input of the next, so the holding
 * must cover every leg's gas together with the first input where they share an asset. A leg after the first is reserved at a margin above the fee read at plan
 * (`LATER_LEG_FEE_MARGIN_PERCENT`), because it is refused or paid at the fee of its own turn, after the funds have moved; the first leg is reserved at the fee as read.
 * `most` holds what the coins' Cryptos answered to `reachesOf`, by `reachKey`: a leg is covered when it takes no more, and a question with no answer covers nothing.
 */
export function fundingOf (legs: readonly Leg[], holdings: readonly Holding[], most: ReadonlyMap<string, bigint> = new Map()): Funding {
  const head = legs[0]
  if (head === undefined) return SHORT
  const held = heldIn(holdings, head.from)
  if (held === undefined || held.balance < head.input) return SHORT
  const owed = new Map<string, { readonly asset: AssetRef, amount: bigint }>()
  const owe = (asset: AssetRef, amount: bigint): void => {
    const known = owed.get(assetKey(asset))
    if (known === undefined) owed.set(assetKey(asset), { asset, amount })
    else known.amount += amount
  }
  owe(head.from, head.input)
  for (const [at, leg] of legs.entries()) {
    const cost = leg.network
    if (cost === undefined) continue
    if (cost.kind === 'gas') {
      owe(cost.asset, at === 0 ? cost.amount : withLaterLegMargin(cost.amount))
      continue
    }
    const reach = reachOf(leg, at, holdings)
    if (reach === undefined) return { kind: 'fee', feeAsset: leg.from }
    const carries = most.get(reachKey(reach))
    if (carries === undefined) return UNREAD
    if (carries < leg.input) return { kind: 'fee', feeAsset: leg.from }
  }
  for (const { asset, amount } of owed.values()) {
    const holding = heldIn(holdings, asset)
    if (holding === undefined || holding.balance < amount) return { kind: 'fee', feeAsset: asset }
  }
  return FUNDED
}
