import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { hex } from '@scure/base'
import { describe, expect, it } from 'vitest'
import { readKeep, writeKeep } from '../keep.js'
import { HASH, keepOf, keyOf, REFUND_KEY } from './swap-builder.js'

const RECORDED = readFileSync(fileURLToPath(new URL('../../main/tests/recorded/keep-v1.txt', import.meta.url)), 'utf8')
const edited = (change: Record<string, unknown>): string => JSON.stringify({ ...JSON.parse(keepOf()) as Record<string, unknown>, ...change })

describe('the note a leg keeps of a swap', () => {
  it('is read back as version 1 was first written, for ever', () => {
    const lock = readKeep(RECORDED)
    expect(lock).toMatchObject({ net: 'mainnet', id: 'Ab12Cd34Ef', height: 900_144, lock: 100_562, sats: 100_000, address: 'bc1pearw63q9rx9zk87tzzvgf74z0dyj037v6ldk9a4kkg62tj557w2q4hc9f9' })
    expect(writeKeep(lock as NonNullable<typeof lock>)).toBe(RECORDED)
  })

  it('holds the public keys, the hash, the height, the amounts and the address, and no key, preimage or signed bytes, in under 500 printable characters', () => {
    const text = keepOf()
    expect(Object.keys(JSON.parse(text) as object)).toEqual(['v', 'net', 'id', 'hash', 'claim', 'refund', 'height', 'lock', 'sats', 'address'])
    expect(text).toMatch(/^[\x20-\x7e]{1,500}$/)
  })

  it('gives the scripts and the output the lock is made of, on mainnet and on regtest', () => {
    const lock = readKeep(keepOf(870_144))
    expect(hex.encode(lock?.paymentHash ?? new Uint8Array())).toBe(hex.encode(HASH))
    expect(lock?.tree).toMatchObject({ refundPublicKey: REFUND_KEY, timeoutBlockHeight: 870_144 })
    expect(Array.from(lock?.outputScript ?? [])).toEqual([0x51, 0x20, ...(lock?.outputKey ?? [])])
    expect(readKeep(keepOf(900_144, 'regtest'))).not.toBeNull()
  })

  it.each<[string, Record<string, unknown>]>([
    ['another address', { address: 'bc1p0000000000000000000000000000000000000000000000000000qqq' }],
    ['a height the leaves were not built for', { height: 900_145 }],
    ['another payment hash', { hash: 'ab'.repeat(32) }],
    ['another refund key', { refund: hex.encode(keyOf(8)) }],
    ['another claim key', { claim: hex.encode(keyOf(4)) }],
    ['a claim key that is not on the curve', { claim: `02${'00'.repeat(32)}` }],
    ['a network the address is not for', { net: 'regtest' }],
    ['a member it does not know', { extra: 1 }],
    ['another version', { v: 2 }],
    ['an amount that is not one', { lock: 0 }]
  ])('is nothing for a note with %s', (_name, change) => {
    expect(readKeep(edited(change))).toBeNull()
  })

  it('is nothing for text that is not a note', () => {
    for (const bad of [undefined, 5, '', 'null', '[]', '{}', 'x'.repeat(3000)]) expect(readKeep(bad)).toBeNull()
  })
})
