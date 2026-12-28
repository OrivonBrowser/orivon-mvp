// How a transaction spent the lockup of a swap: through the leaf Boltz claims with, which shows the preimage in its witness, through the
// leaf the person takes the coins back with, or some other way. Pure functions over finished transaction bytes; the bytes are whatever a
// node answered, so nothing here believes a field before it has been compared with what the browser itself rebuilt.

import { Transaction } from '@scure/btc-signer'
import { bytesToHex } from '@noble/hashes/utils.js'

export interface ReadInput {
  /** The id of the transaction whose output is spent, in the order a person reads it. */
  readonly txid: string
  readonly index: number
  readonly sequence: number
  readonly witness: readonly Uint8Array[]
}

export interface ReadTransaction {
  readonly txid: string
  readonly lockTime: number
  readonly inputs: readonly ReadInput[]
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
}

/** The inputs, outputs and time lock of a finished transaction, or null for bytes that are not exactly one. */
export function readSpendingTransaction (raw: Uint8Array): ReadTransaction | null {
  try {
    const tx = Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
    const inputs = Array.from({ length: tx.inputsLength }, (_, at): ReadInput | null => {
      const input = tx.getInput(at)
      return input.txid === undefined || input.index === undefined ? null : { txid: bytesToHex(input.txid), index: input.index, sequence: input.sequence ?? 0xffffffff, witness: input.finalScriptWitness ?? [] }
    })
    const outputs = Array.from({ length: tx.outputsLength }, (_, at) => {
      const output = tx.getOutput(at)
      return output.script === undefined || output.amount === undefined ? null : { script: output.script, amount: output.amount }
    })
    if (inputs.length === 0 || inputs.some((input) => input === null) || outputs.some((output) => output === null)) return null
    return { txid: tx.id, lockTime: tx.lockTime, inputs: inputs as ReadInput[], outputs: outputs as ReadTransaction['outputs'] }
  } catch {
    return null
  }
}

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
