// Which way a transaction spent the lockup of a swap: through the leaf the service claims with, which shows the preimage in its witness, through the leaf the person
// takes the coins back with, or some other way. The transaction is read by the wallet library's reader, from bytes a node answered, so nothing here believes a
// field before it has been compared with what the page itself rebuilt.
import { schnorr } from '@noble/curves/secp256k1'
import { SigHash, Transaction } from '@scure/btc-signer'
import type { ReadTransaction } from '../../coin-lib/btc/swap-spend.js'
import type { Lock } from './keep.js'

/** The version of a tapscript leaf (BIP-342). */
const TAP_LEAF_VERSION = 0xc0
const SIGNATURE_BYTES = 64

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

/**
 * Whether `raw` carries the signature the lockup of `sats` asks for: the refund leaf's, or the output's own for a spend by the key. A node can answer any bytes, but it cannot
 * make this. Only a spend of the lockup alone can be checked, which is the shape of the refund the person signs.
 */
export function spendIsSigned (raw: Uint8Array, kind: 'refund' | 'other', sats: bigint, lock: Pick<Lock, 'outputScript' | 'outputKey' | 'refundLeaf' | 'tree'>): boolean {
  try {
    const tx = Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
    const witness = tx.inputsLength === 1 ? tx.getInput(0).finalScriptWitness ?? [] : []
    const signature = witness[0]
    if (signature?.length !== SIGNATURE_BYTES || (kind === 'other' && witness.length !== 1)) return false
    const leaf = kind === 'refund' ? lock.refundLeaf : undefined
    const digest = tx.preimageWitnessV1(0, [lock.outputScript], SigHash.DEFAULT, [sats], undefined, leaf, TAP_LEAF_VERSION)
    return schnorr.verify(signature, digest, kind === 'refund' ? lock.tree.refundPublicKey.subarray(1) : lock.outputKey)
  } catch {
    return false
  }
}
