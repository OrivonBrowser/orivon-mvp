// The two checks that bind what a series signs to what its sheet showed. A prepared payload is the step the site asked for and the place the wallet took, and
// nothing else: a Crypto the person installed cannot change a step under the words the sheet drew for it. Signed bytes are the payload they were made from, in
// canonical form, and their sender is the address the sheet named: an Account cannot hand back another transaction, or one that another key signed. Durable;
// it imports viem and noble only.
import { hexToBytes } from '@noble/hashes/utils.js'
import { bytesToHex, parseTransaction, recoverTransactionAddress, serializeTransaction } from 'viem'
import type { Signature, TransactionSerializableEIP1559, TransactionSerializableLegacy, TransactionSerialized } from 'viem'
import { ETH_PAYLOAD_TAGS } from '../sign-payloads/eth.js'
import { parseUnsignedTransaction } from '../sign-payloads/eth-transaction.js'
import type { EthTransaction } from '../sign-payloads/eth-transaction.js'

/** What the site asked of one step, as bytes and numbers. A step with no gas of its own has the wallet's estimate here. */
export interface StepFields {
  /** 20 bytes. */
  readonly to: Uint8Array
  readonly data: Uint8Array
  readonly value: bigint
  readonly gas: bigint
}

const sameBytes = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((byte, at) => byte === b[at])

/** The transaction a payload holds, or null when the payload is not an unsigned transaction. */
export function transactionOf (payload: Uint8Array): EthTransaction | null {
  return payload[0] === ETH_PAYLOAD_TAGS['eth-transaction'] ? parseUnsignedTransaction(payload.subarray(1)) : null
}

/** Whether `payload` is exactly `step` at `nonce` on `chainId`, with no access list. The fees are the wallet's and are read back by the sheet, not compared here. */
export function payloadMatches (payload: Uint8Array, step: StepFields, nonce: number, chainId: number): boolean {
  const tx = transactionOf(payload)
  return tx !== null
    && tx.chainId === BigInt(chainId)
    && tx.nonce === BigInt(nonce)
    && tx.to !== null && sameBytes(tx.to, step.to)
    && sameBytes(tx.data, step.data)
    && tx.value === step.value
    && tx.gasLimit === step.gas
    && tx.accessList.length === 0
}

/** Whether `raw` is the payload `payload` made into one signed transaction in its canonical form, signed by `signer`. */
export async function signedMatches (raw: Uint8Array, payload: Uint8Array, signer: string): Promise<boolean> {
  const unsigned = transactionOf(payload)
  if (unsigned === null) return false
  try {
    const hex = bytesToHex(raw)
    const signed = parseTransaction(hex)
    if (signed.r === undefined || signed.s === undefined || signed.chainId === undefined) return false
    // Serialized again from its fields and its signature, the bytes are the same bytes: no trailing byte, and no spelling the node reads and this does not.
    const { r, s, v, yParity, ...fields } = signed as typeof signed & { v?: bigint, yParity?: number }
    if (serializeTransaction(fields as TransactionSerializableEIP1559 | TransactionSerializableLegacy, { r, s, ...(v === undefined ? {} : { v }), ...(yParity === undefined ? {} : { yParity }) } as Signature) !== hex) return false
    // The parser leaves a field whose value is zero out.
    if (BigInt(signed.chainId) !== unsigned.chainId || BigInt(signed.nonce ?? 0) !== unsigned.nonce || signed.gas !== unsigned.gasLimit || (signed.value ?? 0n) !== unsigned.value) return false
    if (signed.to === undefined || signed.to === null || unsigned.to === null || signed.to.toLowerCase() !== bytesToHex(unsigned.to)) return false
    if (!sameBytes(hexToBytes((signed.data ?? '0x').slice(2)), unsigned.data) || unsigned.accessList.length !== 0) return false
    if (unsigned.type === 2) {
      if (signed.type !== 'eip1559' || (signed.maxFeePerGas ?? 0n) !== unsigned.maxFeePerGas || (signed.maxPriorityFeePerGas ?? 0n) !== unsigned.maxPriorityFeePerGas) return false
      if ((signed.accessList ?? []).length !== 0) return false
    } else if (signed.type !== 'legacy' || (signed.gasPrice ?? 0n) !== unsigned.maxFeePerGas) {
      return false
    }
    return (await recoverTransactionAddress({ serializedTransaction: hex as TransactionSerialized })).toLowerCase() === signer.toLowerCase()
  } catch {
    return false
  }
}
