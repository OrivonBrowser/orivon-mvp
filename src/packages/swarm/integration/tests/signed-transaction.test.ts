import { describe, expect, it } from 'vitest'
import { parseTransaction, serializeTransaction } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { MAX_RAW_BYTES, readSignedTransaction } from '../signed-transaction.js'
import { NODE_ADDRESS, NODE_KEY, OTHER_ADDRESS, OTHER_KEY, calls, eip1559Tx, legacyTx, toPostage } from './node-transactions.test-helpers.js'

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')
const reasonOf = (raw: Uint8Array): string | undefined => { const read = readSignedTransaction(raw); return read.ok ? undefined : read.reason }

describe('reading a signed transaction', () => {
  it('reads a legacy EIP-155 transaction: its fields, its hash and the address that signed it', async () => {
    const data = calls.topUp(`0x${'cd'.repeat(32)}`, 5n)
    const raw = await legacyTx({ data, nonce: 7, gas: 123_456n, gasPrice: 3_000_000_000n })
    const read = readSignedTransaction(raw)
    expect(read.ok).toBe(true)
    if (!read.ok) return
    expect(read.tx).toMatchObject({ type: 0, chainId: 100n, nonce: 7n, gasLimit: 123_456n, maxFeePerGas: 3_000_000_000n, value: 0n, from: NODE_ADDRESS })
    expect(read.tx.to).toBe(toPostage)
    expect(hex(read.tx.data)).toBe(data.slice(2))
    expect(read.tx.hash).toBe(`0x${hex(keccak_256(raw))}`)
  })

  it('reads an EIP-1559 transaction the same way, and says who signed it', async () => {
    const read = readSignedTransaction(await eip1559Tx({ key: OTHER_KEY, nonce: 3, data: calls.approve(toPostage, 9n) }))
    expect(read.ok && read.tx).toMatchObject({ type: 2, chainId: 100n, nonce: 3n, from: OTHER_ADDRESS })
  })

  it('reads a transaction that creates a contract as one with no destination', async () => {
    const read = readSignedTransaction(await legacyTx({ to: null, data: '0x6000' }))
    expect(read.ok && read.tx.to).toBeNull()
  })

  it('refuses a legacy transaction that names no chain, because any chain could replay it', async () => {
    const account = privateKeyToAccount(NODE_KEY)
    const raw = Uint8Array.from(Buffer.from((await account.signTransaction({ type: 'legacy', nonce: 0, gas: 21_000n, gasPrice: 1n, to: `0x${'12'.repeat(20)}`, value: 0n })).slice(2), 'hex'))
    expect(reasonOf(raw)).toBe('no-chain-id')
  })

  it('refuses the types it reads no part of', async () => {
    const account = privateKeyToAccount(NODE_KEY)
    const type1 = await account.signTransaction({ type: 'eip2930', chainId: 100, nonce: 0, gas: 21_000n, gasPrice: 1n, to: `0x${'12'.repeat(20)}`, accessList: [] })
    expect(reasonOf(Uint8Array.from(Buffer.from(type1.slice(2), 'hex')))).toBe('unsupported-type')
    expect(reasonOf(Uint8Array.of(0x03, 0xc0))).toBe('unsupported-type')
  })

  it('refuses bytes that are not exactly one transaction', async () => {
    const raw = await legacyTx({ data: calls.topUp(`0x${'cd'.repeat(32)}`, 5n) })
    expect(reasonOf(new Uint8Array(0))).toBe('malformed')
    expect(reasonOf(new Uint8Array(MAX_RAW_BYTES + 1))).toBe('malformed')
    expect(reasonOf(Uint8Array.of(0x85, 1, 2, 3, 4, 5))).toBe('malformed')
    expect(reasonOf(raw.subarray(0, raw.length - 1))).toBe('malformed')
    expect(reasonOf(Uint8Array.from([...raw, 0]))).toBe('malformed')
    const typed = await eip1559Tx()
    expect(reasonOf(typed.subarray(0, typed.length - 3))).toBe('malformed')
    expect(reasonOf(Uint8Array.from([...typed, 0]))).toBe('malformed')
  })

  it('refuses a signature out of range, and the second spelling of one that is in range', async () => {
    const parsed = parseTransaction(`0x${hex(await legacyTx({ data: calls.topUp(`0x${'cd'.repeat(32)}`, 5n) }))}`)
    expect(parsed.type).toBe('legacy')
    const { r, s, v, ...fields } = parsed as typeof parsed & { r: `0x${string}`, s: `0x${string}`, v: bigint }
    const respelled = (signature: { r: `0x${string}`, s: `0x${string}`, v: bigint }): Uint8Array => Uint8Array.from(Buffer.from(serializeTransaction(fields, signature).slice(2), 'hex'))
    const n = secp256k1.CURVE.n
    const wide = (value: bigint): `0x${string}` => `0x${value.toString(16).padStart(64, '0')}`
    expect(readSignedTransaction(respelled({ r, s, v })).ok).toBe(true)
    expect(reasonOf(respelled({ r, s: wide(n - BigInt(s)), v: v === 235n ? 236n : 235n }))).toBe('malformed')
    expect(reasonOf(respelled({ r, s: wide(0n), v }))).toBe('malformed')
    expect(reasonOf(respelled({ r: wide(n), s, v }))).toBe('malformed')
    expect(reasonOf(respelled({ r, s: wide(n), v }))).toBe('malformed')
  })
})
