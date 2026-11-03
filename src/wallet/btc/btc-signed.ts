// A signed Bitcoin transaction read back: its id, which is known before anything is sent, and what it pays. A payment checks
// these of the bytes it is about to broadcast, which are the finished transaction and not the PSBT it checked earlier.

import { Transaction } from '@scure/btc-signer'

export interface SignedBitcoinTransaction {
  /** 64 lower-case hex digits, the display order of the id. */
  readonly txid: string
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
}

/** The id and outputs of a finished transaction, or null for bytes that are not exactly one. */
export function readSignedBitcoinTransaction (raw: Uint8Array): SignedBitcoinTransaction | null {
  try {
    const tx = Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
    const outputs = Array.from({ length: tx.outputsLength }, (_, index) => {
      const output = tx.getOutput(index)
      return output.script === undefined || output.amount === undefined ? null : { script: output.script, amount: output.amount }
    })
    if (outputs.some((output) => output === null) || tx.inputsLength === 0) return null
    return { txid: tx.id, outputs: outputs as SignedBitcoinTransaction['outputs'] }
  } catch {
    return null
  }
}
