// A signed Ethereum transaction read back: what a payment checks of the bytes it is about to broadcast, and the transaction hash
// that names them. The hash is the keccak-256 of the signed bytes, so it is known before anything is sent.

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
  readonly maxFeePerGas: bigint
}

/** The fields of signed bytes, or null for bytes that are not exactly one signed legacy or EIP-1559 transaction. */
export function readSignedTransaction (raw: Uint8Array): SignedTransaction | null {
  try {
    const hex = bytesToHex(raw)
    const parsed = parseTransaction(hex)
    if (parsed.r === undefined || parsed.s === undefined || parsed.chainId === undefined || parsed.nonce === undefined || parsed.gas === undefined) return null
    const maxFeePerGas = 'maxFeePerGas' in parsed && parsed.maxFeePerGas !== undefined ? parsed.maxFeePerGas : 'gasPrice' in parsed && parsed.gasPrice !== undefined ? parsed.gasPrice : null
    if (maxFeePerGas === null) return null
    return {
      txid: keccak256(hex).toLowerCase(),
      chainId: parsed.chainId,
      nonce: parsed.nonce,
      to: parsed.to === undefined || parsed.to === null ? null : parsed.to.toLowerCase(),
      value: parsed.value ?? 0n,
      data: hexToBytes(parsed.data ?? '0x'),
      gas: parsed.gas,
      maxFeePerGas
    }
  } catch {
    return null
  }
}
