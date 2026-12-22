// What the network charges the legs of a route that are paid from the person's holding, and whether the holding covers it. The planner keeps the charge
// back from what it offers, and the Bitcoin executors ask the same question of the coins they read, so a route is offered when its payments can be built.

import { decodeAddress, scriptKind } from '../wallet/btc/btc-address.js'
import { dataScriptOf, selectSpend } from '../wallet/btc/btc-build.js'
import { BITCOIN_ASSET } from './assets.js'
import { btcFeeOf, btcPricedRate, laterLegRate, withLaterLegMargin } from './fees.js'
import type { AssetRef, HeldCoins, Holding, Leg, LegFee, NetworkCost } from './types.js'
import { assetKey, sameAsset } from './types.js'

const zeros = (length: number): number[] => new Array<number>(length).fill(0)

/** A Taproot output, the largest a payment is built with: the planner knows no address, so the payee is priced at this size and never at less than it is. */
export const LARGEST_PAYEE_SCRIPT: Uint8Array = Uint8Array.from([0x51, 0x20, ...zeros(32)])

const CHANGE_SCRIPT: Readonly<Record<HeldCoins['kind'], Uint8Array>> = {
  p2wpkh: Uint8Array.from([0x00, 0x14, ...zeros(20)]),
  p2tr: LARGEST_PAYEE_SCRIPT
}

/** The coins a later Bitcoin leg may take are priced at the larger input (native segwit) and the larger change (Taproot), since the address that earlier legs pay into is not known. */
const LATER_LEG_KIND: HeldCoins['kind'] = 'p2wpkh'

/** The data output of `bytes` bytes (a memo) a payment carries besides its payee, as the script a build writes. */
export const dataOutputOf = (bytes: number): Uint8Array => dataScriptOf(Uint8Array.from(zeros(bytes)))

const dataOutputsOf = (cost: Extract<NetworkCost, { readonly kind: 'bitcoin' }>): Uint8Array[] => cost.dataBytes === undefined ? [] : [dataOutputOf(cost.dataBytes)]

/** The bytes of an output beside its script: its value and the length of the script. */
const OUTPUT_BYTES = 9

/** Satoshis for a deposit at `rate` satoshis per virtual byte: of the size a payment is allowed for (`btcFeeOf`), and the data output of `dataBytes` bytes it carries. */
export const depositFeeOf = (rate: number, dataBytes?: number): bigint =>
  btcFeeOf(rate) + BigInt(btcPricedRate(rate)) * BigInt(dataBytes === undefined ? 0 : dataOutputOf(dataBytes).length + OUTPUT_BYTES)

/** What the network charges for a leg, as the fee a person reads: the most its gas can cost, or what its deposit costs, in the coin `spent` that it sends. */
export const networkFeeOf = (cost: NetworkCost, spent: AssetRef): LegFee =>
  cost.kind === 'gas' ? { asset: cost.asset, amount: cost.amount } : { asset: spent, amount: depositFeeOf(cost.rate, cost.dataBytes) }

/**
 * Whether a payment of `amount` satoshis to an output of the shape `payee`, and the data outputs `data` it carries, can be built from `coins` at `rate` satoshis per
 * virtual byte, with the network fee: the selection the wallet's build makes, including the most inputs one payment has room for and the dust it leaves out. The change
 * is of the coins' kind unless `change` says otherwise.
 */
export function bitcoinCovers (coins: HeldCoins, amount: bigint, rate: number, payee: Uint8Array = LARGEST_PAYEE_SCRIPT, data: readonly Uint8Array[] = [], change: Uint8Array = CHANGE_SCRIPT[coins.kind]): boolean {
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return false
  return selectSpend({ sats: coins.sats, kind: coins.kind, targetSats: Number(amount), feeRate: rate, outputScripts: [payee, ...data], changeScript: change }).ok
}

/**
 * The coins as a payment is built from them, or undefined when they cannot be: an address that is not of a kind a build pays from, or addresses of both kinds, which the
 * wallet's build refuses because it spends only from addresses of the kind of the one it pays from.
 */
export function heldCoinsOf (coins: readonly { readonly sats: number, readonly address: string }[]): HeldCoins | undefined {
  const kinds = new Set<string>()
  for (const coin of coins) {
    const decoded = decodeAddress(coin.address)
    const found = decoded === null ? undefined : scriptKind(decoded.script)
    if (found !== 'p2wpkh' && found !== 'p2tr') return undefined
    kinds.add(found)
  }
  const [only] = kinds
  return kinds.size === 1 ? { sats: coins.map((coin) => coin.sats), kind: only === 'p2tr' ? 'p2tr' : 'p2wpkh' } : undefined
}

/** What a holding is priced as when its coins are not known: one native segwit coin of the whole sum. */
export function singleCoin (total: bigint): HeldCoins | undefined {
  return total > 0n && total <= BigInt(Number.MAX_SAFE_INTEGER) ? { sats: [Number(total)], kind: 'p2wpkh' } : undefined
}

/**
 * Whether the payment a later Bitcoin leg makes can be built: from the coin an earlier leg delivered, which is at least the leg's input, and the coins the person already
 * holds, the way the build chooses among them. The delivered coin and the held ones sit at addresses of unknown kind, so they are priced at the largest input, payee
 * and change, and a coin too small to pay for its own spend is left out by the same rule that leaves it out of a build. The rate is the one read at plan with the margin
 * of a later leg (`laterLegRate`), since the leg is built after the earlier ones have moved the funds, at the rate of its own turn.
 */
function laterBitcoinCovers (leg: Leg, cost: Extract<NetworkCost, { readonly kind: 'bitcoin' }>, held: Holding | undefined): boolean {
  const owned = held === undefined ? undefined : held.coins ?? singleCoin(held.balance)
  const delivered = leg.input <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(leg.input) : undefined
  if (delivered === undefined) return false
  const coins: HeldCoins = { sats: [delivered, ...(owned?.sats ?? [])], kind: LATER_LEG_KIND }
  return bitcoinCovers(coins, leg.input, laterLegRate(cost.rate), LARGEST_PAYEE_SCRIPT, dataOutputsOf(cost), LARGEST_PAYEE_SCRIPT)
}

/** `short`: the holding does not cover the first leg's input. `fee`: it covers the input and not the network fee of the route's legs, in `feeAsset`. */
export type Funding =
  | { readonly kind: 'funded' }
  | { readonly kind: 'short' }
  | { readonly kind: 'fee', readonly feeAsset: AssetRef }

const FUNDED: Funding = { kind: 'funded' }
const SHORT: Funding = { kind: 'short' }

/**
 * Whether what the person holds pays for a route, the first leg of which leaves from the holding: that leg's input, and the network fee each leg states in the asset it is
 * paid in. The gas of a later leg is paid from the person's own holding of its asset, since what an earlier leg delivers is exactly the input of the next, so the holding
 * must cover every leg's gas together with the first input where they share an asset. A leg after the first is reserved at a margin above the fee read at plan
 * (`LATER_LEG_FEE_MARGIN_PERCENT`), because it is refused or paid at the fee of its own turn, after the funds have moved; the first leg is reserved at the fee as read. A
 * Bitcoin first leg is priced by the coins it would take.
 */
export function fundingOf (legs: readonly Leg[], holdings: readonly Holding[]): Funding {
  const head = legs[0]
  if (head === undefined) return SHORT
  const held = holdings.find((holding) => sameAsset(holding.asset, head.from))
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
    } else if (at === 0) {
      const coins = held.coins ?? singleCoin(held.balance)
      if (coins === undefined || !bitcoinCovers(coins, head.input, cost.rate, LARGEST_PAYEE_SCRIPT, dataOutputsOf(cost))) return { kind: 'fee', feeAsset: BITCOIN_ASSET }
    } else if (!laterBitcoinCovers(leg, cost, holdings.find((entry) => sameAsset(entry.asset, BITCOIN_ASSET)))) {
      return { kind: 'fee', feeAsset: BITCOIN_ASSET }
    }
  }
  for (const { asset, amount } of owed.values()) {
    const holding = holdings.find((entry) => sameAsset(entry.asset, asset))
    if (holding === undefined || holding.balance < amount) return { kind: 'fee', feeAsset: asset }
  }
  return FUNDED
}
