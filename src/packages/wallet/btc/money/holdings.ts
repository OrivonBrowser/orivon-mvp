// What the person holds in Bitcoin at a list of addresses: every unspent output as the balance, and as spendable the confirmed coins one payment can be built from. No node's answer is proven. The
// dollar figure is the price of one bitcoin, and a holding is given without it when no price can be read.
import { BTC_ASSET } from './assets.js'
import { spendable, utxosOf } from './coins.js'
import type { BtcNode } from './node.js'

export interface Holding {
  readonly asset: string
  readonly units: string
  readonly spendable: string
  readonly usd?: string
  readonly proven: false
}

const sum = (coins: readonly { readonly sats: number }[]): string => coins.reduce((total, coin) => total + BigInt(coin.sats), 0n).toString()

/** An empty list when the asset was not asked for, or when the paying addresses cannot be read: that is no holding, never zero. */
export async function btcHoldings (node: BtcNode, addresses: readonly string[], assets: readonly string[]): Promise<Holding[]> {
  if (!assets.includes(BTC_ASSET) || addresses.length === 0) return []
  const coins = await utxosOf(node, addresses).catch((): null => null)
  if (coins === null) return []
  const usd = await node.price()
  return [{ asset: BTC_ASSET, units: sum(coins), spendable: sum(spendable(coins)), ...(usd === undefined ? {} : { usd }), proven: false }]
}
