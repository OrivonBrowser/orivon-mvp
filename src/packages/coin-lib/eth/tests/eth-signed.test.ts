import { describe, expect, it } from 'vitest'
import { hexToBytes, keccak256 } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { readSignedTransaction } from '../eth-signed.js'

const account = privateKeyToAccount(`0x${'11'.repeat(32)}`)
const PAYEE = '0x2222222222222222222222222222222222222222'

describe('a signed Ethereum transaction read back', () => {
  it('reads an EIP-1559 transaction and names it by the hash of its bytes', async () => {
    const signed = await account.signTransaction({ type: 'eip1559', chainId: 1, nonce: 7, to: PAYEE, value: 123n, gas: 21_000n, maxFeePerGas: 30_000_000_000n, maxPriorityFeePerGas: 1_000_000_000n })
    const read = readSignedTransaction(hexToBytes(signed))
    expect(read).toEqual({ txid: keccak256(signed), chainId: 1, nonce: 7, to: PAYEE, value: 123n, data: new Uint8Array(), gas: 21_000n, maxFeePerGas: 30_000_000_000n })
  })

  it('reads a legacy transaction with its gas price as the fee cap, and the calldata', async () => {
    const signed = await account.signTransaction({ type: 'legacy', chainId: 11155111, nonce: 0, to: PAYEE, gas: 60_000n, gasPrice: 5n, data: '0xa9059cbb' })
    const read = readSignedTransaction(hexToBytes(signed))
    expect(read).toMatchObject({ chainId: 11155111, maxFeePerGas: 5n, to: PAYEE, data: Uint8Array.of(0xa9, 0x05, 0x9c, 0xbb) })
  })

  it('reads nothing from an unsigned transaction, a truncated one or noise', async () => {
    const signed = await account.signTransaction({ type: 'eip1559', chainId: 1, nonce: 7, to: PAYEE, value: 1n, gas: 21_000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n })
    const bytes = hexToBytes(signed)
    expect(readSignedTransaction(bytes.subarray(0, bytes.length - 3))).toBeNull()
    expect(readSignedTransaction(Uint8Array.of(1, 2, 3))).toBeNull()
    expect(readSignedTransaction(new Uint8Array())).toBeNull()
    expect(readSignedTransaction(Uint8Array.from([...bytes, 0]))).toBeNull()
  })
})
