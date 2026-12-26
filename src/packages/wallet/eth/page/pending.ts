// A transaction this door sent for a site, until a block holds it. The light client sees no mempool, so a node behind the module says nothing of it, and a
// library that asks for the transaction it just sent waits for one. It is answered from the signed bytes, which say all of it.
import { keccak256, parseTransaction, recoverTransactionAddress } from 'viem'
import type { TransactionSerialized } from 'viem'
import { hexOfBytes, hexOfNumber } from './eip1193-params.js'

/** Transactions kept for one site; the oldest goes for a new one. */
const MAX_PER_SITE = 64

const TYPES: Readonly<Record<string, number>> = { legacy: 0, eip2930: 1, eip1559: 2, eip4844: 3, eip7702: 4 }

type Pending = Readonly<Record<string, unknown>>

const quantity = (value: bigint | number | undefined): string => `0x${(value ?? 0).toString(16)}`

/** The transaction `raw` is, as a node answers one that is not in a block; undefined for bytes that are no signed transaction. */
export async function pendingTransaction (raw: Uint8Array, from?: string): Promise<Pending | undefined> {
  const serialized = hexOfBytes(raw) as TransactionSerialized
  try {
    const tx = parseTransaction(serialized)
    if (tx.r === undefined || tx.s === undefined || tx.type === undefined) return undefined
    const sender = from ?? await recoverTransactionAddress({ serializedTransaction: serialized })
    const fees = tx.maxFeePerGas === undefined
      ? { gasPrice: quantity(tx.gasPrice) }
      : { gasPrice: quantity(tx.maxFeePerGas), maxFeePerGas: quantity(tx.maxFeePerGas), maxPriorityFeePerGas: quantity(tx.maxPriorityFeePerGas) }
    return {
      hash: keccak256(serialized),
      blockHash: null,
      blockNumber: null,
      transactionIndex: null,
      from: sender.toLowerCase(),
      to: tx.to ?? null,
      nonce: hexOfNumber(tx.nonce ?? 0),
      value: quantity(tx.value),
      gas: quantity(tx.gas),
      ...fees,
      input: tx.data ?? '0x',
      type: hexOfNumber(TYPES[tx.type] ?? 0),
      ...(tx.chainId === undefined ? {} : { chainId: hexOfNumber(tx.chainId) }),
      v: quantity(tx.v ?? BigInt(tx.yParity ?? 0)),
      // The numbers of a signature are written without leading zeros.
      r: quantity(BigInt(tx.r)),
      s: quantity(BigInt(tx.s)),
      ...(tx.type === 'legacy' ? {} : { yParity: hexOfNumber(tx.yParity ?? 0), accessList: ('accessList' in tx ? tx.accessList : undefined) ?? [] })
    }
  } catch {
    return undefined
  }
}

export interface SentTransactions {
  readonly keep: (origin: string, transaction: Pending | undefined) => void
  /** What to answer for `hash`, given what the node answered: the node's once it has a block for it, after which it is forgotten here. */
  readonly answer: (origin: string, hash: string, node: unknown) => unknown
  readonly mined: (origin: string, hash: string) => void
}

export function createSentTransactions (): SentTransactions {
  const sites = new Map<string, Map<string, Pending>>()
  const drop = (origin: string, hash: string): void => { sites.get(origin)?.delete(hash.toLowerCase()) }
  return {
    keep (origin, transaction) {
      if (transaction === undefined) return
      const mine = sites.get(origin) ?? new Map<string, Pending>()
      sites.set(origin, mine)
      mine.set(String(transaction['hash']).toLowerCase(), transaction)
      for (const old of mine.keys()) {
        if (mine.size <= MAX_PER_SITE) break
        mine.delete(old)
      }
    },
    answer (origin, hash, node) {
      if (node === null) return sites.get(origin)?.get(hash.toLowerCase()) ?? null
      if ((node as { readonly blockNumber?: unknown }).blockNumber !== null) drop(origin, hash)
      return node
    },
    mined: drop
  }
}
