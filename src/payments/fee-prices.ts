// What a fee and a dollar limit are worth in the unit a payment is priced in, from the prices the Cryptos gave with the amounts the person holds.
// A price is kept only while it is recent, and a coin with none is not priced: a rule about fees then breaks rather than guessing.

import { parseUnits } from './units.js'
import type { RuleContext } from './rules.js'
import type { AssetRef, LegFee } from './types.js'

/** A price older than this says too little about what a fee costs now. */
export const FEE_PRICE_TTL_MS = 60 * 60_000

/** How far a rate may stand from the kept prices before the difference counts as a cost, in percent: a price moves this much inside the hour one is kept. */
export const RATE_MARGIN_PERCENT = 5n

const SCALE = 18
/** The decimals of the coins a fee is paid in. A dollar stablecoin and the dollar are one dollar. */
const COIN_DECIMALS: Readonly<Record<string, number>> = { ETH: 18, BTC: 8, USDC: 6 }
const DOLLAR: ReadonlySet<string> = new Set(['USD', 'USDC'])

const symbolOf = (asset: AssetRef | string): string => (typeof asset === 'string' ? asset : asset.asset).split('@')[0] ?? ''

export interface FeePrices {
  /** Keeps the dollars for one `asset` that a Crypto gave with an amount; anything that is no price is ignored. */
  readonly note: (asset: string, usd: string) => void
  readonly context: (unit: RuleContext['unit']) => RuleContext
}

export function createFeePrices (now: () => number): FeePrices {
  const read = new Map<string, { readonly usd: bigint, readonly at: number }>()

  /** Dollars for one of `symbol`, at `SCALE` decimals. */
  const dollarsOf = (symbol: string): bigint | undefined => {
    if (DOLLAR.has(symbol)) return 10n ** BigInt(SCALE)
    const held = read.get(symbol)
    return held !== undefined && now() - held.at <= FEE_PRICE_TTL_MS ? held.usd : undefined
  }

  /** `usd` dollars (at `SCALE` decimals) in base units of `unit`. */
  const inUnit = (usd: bigint, unit: RuleContext['unit']): bigint | undefined => {
    const price = dollarsOf(unit.symbol)
    return price === undefined || price === 0n ? undefined : (usd * 10n ** BigInt(unit.decimals) + price - 1n) / price
  }

  const priceOf = ({ asset, amount }: LegFee, unit: RuleContext['unit']): bigint | undefined => {
    if (amount === 0n) return 0n
    const symbol = symbolOf(asset)
    const decimals = COIN_DECIMALS[symbol]
    const price = dollarsOf(symbol)
    if (decimals === undefined || price === undefined) return undefined
    // Rounded up: a limit must not be passed by a fraction dropped.
    const scale = 10n ** BigInt(decimals)
    return inUnit((amount * price + scale - 1n) / scale, unit)
  }

  return {
    note (asset, usd) {
      const parsed = parseUnits(usd, SCALE)
      if (parsed.ok) read.set(symbolOf(asset), { usd: parsed.units, at: now() })
    },
    context: (unit) => ({
      unit,
      priceFee: (fee: LegFee) => priceOf(fee, unit),
      rateLoss: ({ from, to, input, output }) => {
        // The coins of a test network are worth nothing, whatever a pool there says.
        if (from.asset === to.asset || [from, to].some(({ asset }) => asset.includes('@'))) return undefined
        const paid = priceOf({ asset: from, amount: input }, unit)
        const got = priceOf({ asset: to, amount: output }, unit)
        if (paid === undefined || got === undefined) return undefined
        return (paid - got) * 100n > paid * RATE_MARGIN_PERCENT ? paid - got : 0n
      },
      fromDollars: (dollars) => {
        const parsed = parseUnits(dollars, SCALE)
        return parsed.ok ? inUnit(parsed.units, unit) : parsed.reason === 'zero' ? 0n : undefined
      }
    })
  }
}
