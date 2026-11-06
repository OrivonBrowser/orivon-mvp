// What the network charges a leg that is paid from the person's holding, and whether the holding covers it. The planner keeps the charge back from
// what it offers, and the Bitcoin executor asks the same question of the coins it reads, so a route is offered when its payment can be built.

import { decodeAddress, scriptKind } from '../wallet/btc/btc-address.js'
import { selectSpend } from '../wallet/btc/btc-build.js'
import type { HeldCoins, Holding, Leg } from './types.js'
import { sameAsset } from './types.js'

const zeros = (length: number): number[] => new Array<number>(length).fill(0)

/** A Taproot output, the largest a payment is built with: the planner knows no address, so the payee is priced at this size and never at less than it is. */
export const LARGEST_PAYEE_SCRIPT: Uint8Array = Uint8Array.from([0x51, 0x20, ...zeros(32)])

const CHANGE_SCRIPT: Readonly<Record<HeldCoins['kind'], Uint8Array>> = {
  p2wpkh: Uint8Array.from([0x00, 0x14, ...zeros(20)]),
  p2tr: LARGEST_PAYEE_SCRIPT
}

/**
 * Whether a payment of `amount` satoshis to an output of the shape `payee` can be built from `coins` at `rate` satoshis per virtual byte, with the network
 * fee: the selection the wallet's build makes, including the most inputs one payment has room for.
 */
export function bitcoinCovers (coins: HeldCoins, amount: bigint, rate: number, payee: Uint8Array = LARGEST_PAYEE_SCRIPT): boolean {
  if (amount <= 0n || amount > BigInt(Number.MAX_SAFE_INTEGER)) return false
  return selectSpend({ sats: coins.sats, kind: coins.kind, targetSats: Number(amount), feeRate: rate, outputScripts: [payee], changeScript: CHANGE_SCRIPT[coins.kind] }).ok
}

/** The coins as a payment is built from them, or undefined when they are not all at addresses of one kind a build pays from. */
export function heldCoinsOf (coins: readonly { readonly sats: number, readonly address: string }[]): HeldCoins | undefined {
  let kind: HeldCoins['kind'] | undefined
  for (const coin of coins) {
    const decoded = decodeAddress(coin.address)
    const found = decoded === null ? undefined : scriptKind(decoded.script)
    if ((found !== 'p2wpkh' && found !== 'p2tr') || (kind !== undefined && kind !== found)) return undefined
    kind = found
  }
  return kind === undefined ? undefined : { sats: coins.map((coin) => coin.sats), kind }
}

/** `short`: the holding does not cover the input itself. `fee`: it covers the input and not the network fee on top. */
export type Funding = 'funded' | 'short' | 'fee'

/** Whether what the person holds pays for the leg that leaves from the holding: its input, and the network fee the leg states, in the asset the network is paid in. */
export function fundingOf (leg: Leg, holdings: readonly Holding[]): Funding {
  const held = holdings.find((holding) => sameAsset(holding.asset, leg.from))
  if (held === undefined || held.balance < leg.input) return 'short'
  const cost = leg.network
  if (cost === undefined) return 'funded'
  if (cost.kind === 'bitcoin') {
    const coins: HeldCoins | undefined = held.coins ?? (held.balance <= BigInt(Number.MAX_SAFE_INTEGER) ? { sats: [Number(held.balance)], kind: 'p2wpkh' } : undefined)
    return coins !== undefined && bitcoinCovers(coins, leg.input, cost.rate) ? 'funded' : 'fee'
  }
  if (sameAsset(cost.asset, leg.from)) return held.balance >= leg.input + cost.amount ? 'funded' : 'fee'
  const native = holdings.find((holding) => sameAsset(holding.asset, cost.asset))
  return native !== undefined && native.balance >= cost.amount ? 'funded' : 'fee'
}
