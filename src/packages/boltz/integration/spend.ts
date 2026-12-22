// Which way a transaction spent the lockup of a swap: through the leaf the service claims with, which shows the preimage in its witness, through the leaf the person
// takes the coins back with, or some other way. The transaction is read by the wallet library's reader, from bytes a node answered, so nothing here believes a
// field before it has been compared with what the page itself rebuilt.
import type { ReadTransaction } from '../../../wallet/btc/swap-spend.js'

/** An output of a swap's lockup. */
export interface Outpoint {
  readonly txid: string
  readonly index: number
}

export type SwapSpend =
  /** Through the claim leaf; `preimage` is the witness item that leaf is given, which the reader still has to check against the payment hash. */
  | { readonly kind: 'claim', readonly preimage: Uint8Array }
  /** Through the refund leaf. */
  | { readonly kind: 'refund' }
  /** Any other way: a key-path spend, or a witness of a shape neither leaf takes. */
  | { readonly kind: 'other' }

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The way `tx` spends `outpoint`, or null when it does not spend it. `claimLeaf` and `refundLeaf` are the scripts the browser rebuilt. */
export function classifySpend (tx: ReadTransaction, outpoint: Outpoint, claimLeaf: Uint8Array, refundLeaf: Uint8Array): SwapSpend | null {
  const input = tx.inputs.find((candidate) => candidate.txid === outpoint.txid && candidate.index === outpoint.index)
  if (input === undefined) return null
  const { witness } = input
  const leaf = witness.length >= 2 ? witness[witness.length - 2] : undefined
  if (witness.length === 4 && leaf !== undefined && sameBytes(leaf, claimLeaf)) return { kind: 'claim', preimage: witness[1] as Uint8Array }
  if (witness.length === 3 && leaf !== undefined && sameBytes(leaf, refundLeaf)) return { kind: 'refund' }
  return { kind: 'other' }
}
