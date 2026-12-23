// What payments cost before they are built, and the most the first of them can carry. The fee is each payment's at the node's rate, or the rate a deposit asks when that is higher, over the size of a
// few inputs, the payment, its memo and the change; what a payment really pays is what its inputs leave over, which `build` answers. The most is over the very coins, by the selection `build` makes
// of them (`btc-build.ts`), at the rate rounded up: whatever is under it can be built, and at a whole rate nothing over it can.
import type { MoneyRefusal } from '../../../../wallet/crypto.js'
import { decodeAddress, networkAccepts, outputVBytes, scriptKind } from '../../../../wallet/btc/btc-address.js'
import type { DecodedAddress } from '../../../../wallet/btc/btc-address.js'
import { dataScriptOf, MAX_DATA_BYTES, mostSpend } from '../../../../wallet/btc/btc-build.js'
import { spendable, utxosOf } from './coins.js'
import { boundsReason, boundsWords, btcFeeOf, btcRateInBounds, DEPOSIT_RATE_TOO_HIGH_WORDS } from './fees.js'
import { btcMove } from './move.js'
import type { BtcMove } from './move.js'
import type { BtcNode } from './node.js'

export type CostReply =
  | { readonly ok: true, readonly fee: string, readonly reserve: string, readonly most?: string }
  | { readonly ok: false, readonly words: string, readonly reason: MoneyRefusal }

/** What a payment made after others is priced with: satoshis one of them will have delivered to the sources by then, and how much dearer than now the network is taken to be, in percent. */
export interface Later {
  readonly arriving?: bigint
  readonly margin?: number
}

/** A Taproot output, the largest a payment is built with: a payee not said is priced at this size, and never at less than it is. */
const LARGEST_PAYEE: Uint8Array = Uint8Array.from([0x51, 0x20, ...new Array<number>(32).fill(0)])
/** An address that is no payee: a move that names none is read with it in place of one. */
const NO_PAYEE = ''

const refused = (words: string, reason: MoneyRefusal = 'other'): CostReply => ({ ok: false, words, reason })

/** A move as `cost` takes it: the payee may not be known yet. */
const moveOf = (value: unknown): BtcMove | null =>
  btcMove(typeof value === 'object' && value !== null && !('to' in value && value.to !== undefined) ? { ...value, to: NO_PAYEE } : value)

const memoOf = (move: BtcMove): Uint8Array[] => move.memo === undefined ? [] : [new TextEncoder().encode(move.memo)]
const dataOf = (move: BtcMove): Uint8Array[] => memoOf(move).map(dataScriptOf)

/** The rate a payment is priced at: a whole satoshi per virtual byte, and `margin` percent more when it is made later. */
const pricedAt = (rate: number, margin: number): number => Math.ceil(Math.ceil(rate) * (100 + margin) / 100)

/** The address every source must be like: a payment is built from the coins of one kind of address of one network. */
function sourceKind (addresses: readonly string[]): (DecodedAddress & { readonly pays: 'p2wpkh' | 'p2tr' }) | null {
  const read = addresses.map((address) => decodeAddress(address))
  const [first] = read
  if (first === null || first === undefined) return null
  const pays = scriptKind(first.script)
  if (pays !== 'p2wpkh' && pays !== 'p2tr') return null
  return read.every((other) => other !== null && other.network === first.network && scriptKind(other.script) === pays) ? { ...first, pays } : null
}

export async function btcCost (node: BtcNode, moves: readonly unknown[], sources: readonly string[] | null = null, later: Later | null = null): Promise<CostReply> {
  const read = moves.map(moveOf)
  const [first] = read
  if (first === undefined || first === null || read.some((move) => move === null)) return refused('this is not a Bitcoin payment')
  if ((read as readonly BtcMove[]).some((move) => memoOf(move).some((memo) => memo.length > MAX_DATA_BYTES))) return refused('the memo does not fit in a Bitcoin data output')
  const from = sources === null || sources.length === 0 ? null : sourceKind(sources)
  if (sources !== null && sources.length > 0 && from === null) return refused('the paying address cannot be read')
  const payee = first.to === NO_PAYEE ? undefined : decodeAddress(first.to)
  if (from !== null && (payee === null || (payee !== undefined && !networkAccepts(from.network, payee)))) return refused('the payee is not a Bitcoin address')
  const rate = await node.feeRate()
  if (!btcRateInBounds(rate)) return refused(boundsWords(rate), boundsReason(rate))
  const margin = later?.margin ?? 0
  const rates: number[] = []
  let fee = 0n
  for (const move of read as readonly BtcMove[]) {
    const paid = Math.max(rate, move.feeRate ?? 0)
    if (!btcRateInBounds(paid)) return refused(DEPOSIT_RATE_TOO_HIGH_WORDS, 'fee-too-high')
    const priced = pricedAt(paid, margin)
    rates.push(priced)
    fee += btcFeeOf(priced) + BigInt(priced) * BigInt(dataOf(move).reduce((sum, script) => sum + outputVBytes(script), 0))
  }
  const cost = { ok: true, fee: fee.toString(), reserve: fee.toString() } as const
  if (from === null || sources === null) return cost
  const coins = spendable(await utxosOf(node, sources))
  const arriving = later?.arriving === undefined ? [] : [Number(later.arriving)]
  const most = mostSpend({ sats: [...arriving, ...coins.map((coin) => coin.sats)], kind: from.pays, feeRate: rates[0] as number, outputScripts: [payee?.script ?? LARGEST_PAYEE, ...dataOf(first)] })
  return { ...cost, most: most.toString() }
}
