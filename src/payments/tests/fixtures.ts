import type { FacilitatorQuoter } from '../facilitator.js'
import type { AssetRef, Custody, Holding, Leg, LegRequest, Mechanism, QuotedLeg, Route, SupportedAsset } from '../types.js'
import { weakestLeg } from '../weakest-leg.js'

export const NOW = 1_800_000_000_000

export const LN: AssetRef = { code: 'LN_0_1', asset: 'BTC' }
export const BTC: AssetRef = { code: 'BTC_0_1', asset: 'BTC' }
export const ETH: AssetRef = { code: 'ETH_0_1', asset: 'ETH' }
export const USDC: AssetRef = { code: 'ETH_0_1', asset: 'USDC' }

export const SUPPORTED: readonly SupportedAsset[] = [
  { asset: LN, decimals: 8 },
  { asset: BTC, decimals: 8 },
  { asset: ETH, decimals: 18 },
  { asset: USDC, decimals: 6 },
]

export const ASK = { unit: { symbol: 'USD', decimals: 2 }, accepts: [{ asset: USDC, amount: '25.00' }] } as const

export const hold = (asset: AssetRef, balance: bigint): Holding => ({ asset, balance })

export function quoted(request: LegRequest, over: Partial<QuotedLeg> = {}): QuotedLeg {
  return {
    from: request.from,
    to: request.to,
    mechanism: 'swap',
    input: request.amount + 10n,
    output: request.amount,
    fee: { asset: request.from, amount: 10n },
    expiresAt: NOW + 60_000,
    duration: { expected: 60, worst: 600 },
    custody: 'none',
    whoCanStop: ['nobody'],
    ifItFails: 'The transaction reverts and nothing moves.',
    ...over,
  }
}

export interface Recorded extends FacilitatorQuoter {
  readonly requests: LegRequest[]
}

/** A quoter that answers `answer` for the pairs in `pairs` (`FROM>TO` as `code:asset`), and records every request. */
export function quoter(id: string, pairs: readonly string[], answer: (request: LegRequest) => unknown[] = (request) => [quoted(request)], mechanisms: readonly Mechanism[] = ['swap', 'transfer', 'lightning', 'atomic-swap', 'shield']): Recorded {
  const requests: LegRequest[] = []
  return {
    id,
    origin: `https://${id}.example`,
    mechanisms,
    requests,
    quote: async (request) => {
      requests.push(request)
      const key = `${request.from.code}:${request.from.asset}>${request.to.code}:${request.to.asset}`
      return pairs.includes(key) ? (answer(request) as QuotedLeg[]) : []
    },
  }
}

export const pair = (from: AssetRef, to: AssetRef): string => `${from.code}:${from.asset}>${to.code}:${to.asset}`

export function leg(over: Partial<Leg> = {}): Leg {
  const custody: Custody = over.custody ?? 'none'
  return {
    from: ETH,
    to: USDC,
    mechanism: 'swap',
    input: 1000n,
    output: 900n,
    fee: { asset: ETH, amount: 1n },
    expiresAt: NOW + 60_000,
    duration: { expected: 60, worst: 600 },
    custody,
    ifItFails: 'Nothing moves.',
    facilitator: 'builtin:uniswap',
    provider: 'https://uniswap.example',
    score: 'not-rated',
    inputs: { custody, timelockBlocks: null, whoCanStop: ['nobody'] },
    ...over,
  }
}

export function route(legs: readonly Leg[], over: Partial<Route> = {}): Route {
  return {
    id: legs.map((one) => `${one.facilitator}:${one.input}`).join('>'),
    paymentType: 'ethereum',
    legs,
    score: weakestLeg(legs),
    expiresAt: Math.min(...legs.map((one) => one.expiresAt)),
    duration: { expected: legs.reduce((sum, one) => sum + one.duration.expected, 0), worst: legs.reduce((sum, one) => sum + one.duration.worst, 0) },
    ...over,
  }
}
