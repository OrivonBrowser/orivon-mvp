// The coins the transfer beside this one (`coins-transfer.ts`) builds a Bitcoin payment from, and whether they pay for it. The planner asks the coin's Crypto instead (`money.cost`).
import { MAX_OWN_INDEXES } from '../../../wallet/address-groups.js'
import { decodeAddress, scriptKind } from '../../../wallet/btc/btc-address.js'
import { buildableCoins, selectSpend } from '../../../wallet/btc/btc-build.js'
import { inPool } from '../../wallet/holdings.js'

const zeros = (length: number): number[] => new Array<number>(length).fill(0)

/** Satoshis of each coin one payment can be built from, and the kind of address they sit at, which decides the size of an input and of the change. */
export interface HeldCoins { readonly sats: readonly number[], readonly kind: 'p2wpkh' | 'p2tr' }

export interface OwnCoin { readonly txid: string, readonly index: number, readonly sats: number, readonly address: string }

/** A Taproot output, the largest a payment is built with: a payee not said is priced at this size and never at less than it is. */
export const LARGEST_PAYEE_SCRIPT: Uint8Array = Uint8Array.from([0x51, 0x20, ...zeros(32)])

const CHANGE_SCRIPT: Readonly<Record<HeldCoins['kind'], Uint8Array>> = {
  p2wpkh: Uint8Array.from([0x00, 0x14, ...zeros(20)]),
  p2tr: LARGEST_PAYEE_SCRIPT
}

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

/** The receive address and the change address beside it, then at most one receive address for each index the wallet took for the person's own receiving. */
const MAX_PAYMENT_ADDRESSES = 2 + MAX_OWN_INDEXES

/** The receive address and the change address: a payment is built from these before anything else, so their reads must not fail unnoticed. */
const PAYING_ADDRESSES = 2

/**
 * Reads of the node a payment's coins may be waiting on at once. The browser's own calls on a code share a limit of 16 in flight whichever site they serve
 * (`USE_LIMITS.inFlightPerCode`), so a read of this width leaves room for the payment reads of three other sites at the same moment.
 */
export const COIN_READ_WIDTH = 4

const isCoin = (value: unknown): value is { txid: string, index: number, sats: number, height: number | null } =>
  typeof value === 'object' && value !== null && typeof (value as OwnCoin).txid === 'string' && Number.isSafeInteger((value as OwnCoin).index) && Number.isSafeInteger((value as OwnCoin).sats)

/**
 * The confirmed coins of the addresses that one payment can be built from (`buildableCoins`). A coin still in the pool is not spent: its payer can
 * still take it back. The first address is read alone, so a node that cannot answer is found out by one read. The first two addresses are the
 * paying address and its change address, and a read of either that fails fails the whole read, which is no holding and never zero. A refund
 * address that cannot be read, because the node did not answer or the browser's limit on reads was reached, holds nothing here: a smaller sum
 * is the safe direction, and a Bitcoin payment that needs the coin is refused at the check of the executor.
 */
export async function confirmedCoinsOf (addresses: readonly string[], net: (fn: string, args: readonly unknown[]) => Promise<unknown>): Promise<OwnCoin[]> {
  const read = async (address: string): Promise<OwnCoin[]> => {
    const found = await net('getUTXOs', [address])
    return Array.isArray(found) ? found.flatMap((coin): OwnCoin[] => isCoin(coin) && coin.height !== null ? [{ txid: coin.txid, index: coin.index, sats: coin.sats, address }] : []) : []
  }
  const listed = addresses.slice(0, MAX_PAYMENT_ADDRESSES)
  const [first, ...rest] = listed
  if (first === undefined) return []
  const coins = await read(first)
  const settled = await inPool(rest.map((address, at) => ({ address, paying: at + 1 < PAYING_ADDRESSES })), COIN_READ_WIDTH, async ({ address, paying }) => paying ? await read(address) : await read(address).catch((): OwnCoin[] => []))
  return buildableCoins([...coins, ...settled.flat()])
}
