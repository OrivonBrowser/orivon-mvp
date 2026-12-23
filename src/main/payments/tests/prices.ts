// What moves cost, as the wallet package's own Cryptos price them over nodes that answer the fees a test names. No host and no node are real.
import type { EthFees } from '../../../packages/wallet/eth/money/fees.js'
import { rigMoney } from '../executors/tests/rig-money.js'
import { createPrices } from '../network-cost.js'
import type { PriceMoves } from '../network-cost.js'

export interface FeeReads {
  readonly ethereumChain?: () => Promise<number | null>
  readonly ethereumFees?: () => Promise<EthFees | null>
  readonly bitcoinFeeRate?: () => Promise<number | null>
  /** The code at every address, or a failure when it cannot be read; none when left out. */
  readonly code?: () => Promise<Uint8Array>
}

export function pricesOver (reads: FeeReads): (origin: string) => PriceMoves {
  const none = async (): Promise<null> => await Promise.resolve(null)
  const nodes = { eth: { chainId: async () => await (reads.ethereumChain?.() ?? 1) ?? 0, fees: reads.ethereumFees ?? none, code: reads.code ?? (async () => new Uint8Array()) }, btc: { feeRate: reads.bitcoinFeeRate ?? none } }
  return createPrices(rigMoney(() => nodes as unknown as ReturnType<Parameters<typeof rigMoney>[0]>), 15_000)
}
