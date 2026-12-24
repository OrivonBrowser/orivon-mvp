// A signed transaction read back with viem and @scure/btc-signer, for a test of core that asserts on the bytes core was handed to broadcast. Core's own
// tests read them here rather than with the coin library, which only the packages import.
import { Transaction } from '@scure/btc-signer'
import { bytesToHex, hexToBytes, keccak256, parseTransaction } from 'viem'

export interface SignedTransaction {
  /** `0x` and 64 lower-case digits. */
  readonly txid: string
  readonly chainId: number
  readonly nonce: number
  /** Lower-case; null for a contract creation. */
  readonly to: string | null
  readonly value: bigint
  readonly data: Uint8Array
  readonly gas: bigint
  /** The gas price of a legacy transaction. */
  readonly maxFeePerGas: bigint
}

/** The fields of one signed Ethereum transaction, or null for bytes that are not one. */
export function readSignedTransaction (raw: Uint8Array): SignedTransaction | null {
  try {
    const hex = bytesToHex(raw)
    const parsed = parseTransaction(hex)
    if (parsed.r === undefined || parsed.s === undefined || parsed.chainId === undefined || parsed.nonce === undefined || parsed.gas === undefined) return null
    const maxFeePerGas = 'maxFeePerGas' in parsed && parsed.maxFeePerGas !== undefined ? parsed.maxFeePerGas : 'gasPrice' in parsed ? parsed.gasPrice : undefined
    if (maxFeePerGas === undefined) return null
    return { txid: keccak256(hex).toLowerCase(), chainId: parsed.chainId, nonce: parsed.nonce, to: parsed.to?.toLowerCase() ?? null, value: parsed.value ?? 0n, data: hexToBytes(parsed.data ?? '0x'), gas: parsed.gas, maxFeePerGas }
  } catch {
    return null
  }
}

export interface SpendingTransaction {
  /** 64 lower-case hex digits, the display order of the id. */
  readonly txid: string
  readonly inputs: readonly { readonly txid: string, readonly index: number }[]
  readonly outputs: readonly { readonly script: Uint8Array, readonly amount: bigint }[]
}

/** The id, inputs and outputs of one finished Bitcoin transaction, or null for bytes that are not one. */
export function readSpendingTransaction (raw: Uint8Array): SpendingTransaction | null {
  try {
    const tx = Transaction.fromRaw(raw, { allowUnknownOutputs: true, allowUnknownInputs: true, disableScriptCheck: true })
    const inputs = Array.from({ length: tx.inputsLength }, (_, at) => tx.getInput(at))
    const outputs = Array.from({ length: tx.outputsLength }, (_, at) => tx.getOutput(at))
    if (inputs.length === 0 || inputs.some((input) => input.txid === undefined || input.index === undefined) || outputs.some((output) => output.script === undefined || output.amount === undefined)) return null
    return {
      txid: tx.id,
      inputs: inputs.map((input) => ({ txid: bytesToHex(input.txid as Uint8Array).slice(2), index: input.index as number })),
      outputs: outputs.map((output) => ({ script: output.script as Uint8Array, amount: output.amount as bigint }))
    }
  } catch {
    return null
  }
}
