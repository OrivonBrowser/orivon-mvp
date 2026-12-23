// The coins of a list of addresses, as a payment and a balance read them. The first address is read alone, so a node that cannot answer is found out by one read. For a payment the first two are
// the paying address and its change address, and a read of either that fails fails the whole read; any other that cannot be read holds nothing, since a payment that needs the coin is refused when it
// is built. A balance asks for every address (`every`): a sum short of one is a wrong number, so any read that fails fails it all.
import { buildableCoins } from '../../../../wallet/btc/btc-build.js'
import type { BtcNode, Utxo } from './node.js'

export interface OwnCoin {
  readonly txid: string
  readonly index: number
  readonly sats: number
  readonly address: string
}

const PAYING_ADDRESSES = 2
/** Reads of the node in flight at once, so one call leaves room for others on the code's own limit. */
export const READ_WIDTH = 4

export const outpointOf = (coin: { readonly txid: string, readonly index: number }): string => `${coin.txid}:${String(coin.index)}`

async function inPool<In, Out> (given: readonly In[], width: number, run: (one: In) => Promise<Out>): Promise<Out[]> {
  const out = new Array<Out>(given.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(width, given.length) }, async () => {
    for (let at = next++; at < given.length; at = next++) out[at] = await run(given[at] as In)
  }))
  return out
}

/** Every unspent output of `addresses`, the confirmed and the pooled, each with the address it is at. */
export async function utxosOf (node: Pick<BtcNode, 'utxos'>, addresses: readonly string[], options: { readonly every?: true } = {}): Promise<(Utxo & { readonly address: string })[]> {
  const read = async (address: string): Promise<(Utxo & { readonly address: string })[]> => (await node.utxos(address)).map((coin) => ({ ...coin, address }))
  const [first, ...rest] = [...new Set(addresses)]
  if (first === undefined) return []
  const coins = await read(first)
  const settled = await inPool(rest.map((address, at) => ({ address, paying: options.every === true || at + 1 < PAYING_ADDRESSES })), READ_WIDTH, async ({ address, paying }) => paying ? await read(address) : await read(address).catch(() => []))
  return [...coins, ...settled.flat()]
}

/** The confirmed coins that one payment can be built from (`buildableCoins`). A coin still in the pool is not spent: its payer can still take it back. */
export function spendable (coins: readonly (Utxo & { readonly address: string })[]): OwnCoin[] {
  return buildableCoins(coins.flatMap(({ txid, index, sats, address, height }) => height !== null ? [{ txid, index, sats, address }] : []))
}
