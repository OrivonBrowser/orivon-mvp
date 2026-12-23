import { base58check, base64, hex } from '@scure/base'
import { sha256 } from '@noble/hashes/sha2.js'
import { describe, expect, it } from 'vitest'
import { decodeAddress, scriptKind } from '../btc-address.js'
import { messageHash, signSimple, toSignTxid, toSpendTxid, verifySimple } from '../bip322.js'
import { vectors } from './vector-rows.js'

const text = new TextEncoder()
const check58 = base58check(sha256)

function privateKeyOfWif (wif: string): Uint8Array {
  const raw = check58.decode(wif)
  return raw.subarray(1, 33)
}

const scriptOf = (address: string): Uint8Array => decodeAddress(address)?.script ?? new Uint8Array()

describe('the published message hashes and transaction ids', () => {
  for (const row of vectors.messages.hashes) {
    it(`agree for ${JSON.stringify(row.message)} at ${row.address}`, () => {
      const message = text.encode(row.message)
      const script = scriptOf(row.address)
      expect(hex.encode(messageHash(message))).toBe(row.messageHash)
      expect(toSpendTxid(script, message)).toBe(row.toSpendTxid)
      expect(toSignTxid(script, message)).toBe(row.toSignTxid)
    })
  }
})

describe('the published simple signatures', () => {
  for (const row of vectors.messages.simple) {
    row.signatures.forEach((signature, at) => {
      it(`${row.type} signature ${String(at + 1)} of ${JSON.stringify(row.message)} verifies`, () => {
        const message = text.encode(row.message)
        expect(verifySimple(row.address, message, signature)).toBe(true)
        expect(verifySimple(row.address, message, signature.replace(/^smp/, ''))).toBe(true)
        expect(verifySimple(row.address, text.encode(`${row.message}.`), signature)).toBe(false)
      })
    })

    it(`${row.type}: a signature made here for ${JSON.stringify(row.message)} verifies and is of the published shape`, () => {
      const message = text.encode(row.message)
      const key = privateKeyOfWif(row.privateKeysWif[0] ?? '')
      const script = scriptOf(row.address)
      const stack = signSimple(message, key, script)
      expect(stack).not.toBeNull()
      if (stack === null) return
      expect(verifySimple(row.address, message, stack)).toBe(true)
      expect(verifySimple(row.address, message, base64.encode(stack))).toBe(true)
      const published = base64.decode((row.signatures[0] ?? '').replace(/^smp/, ''))
      expect(stack.length).toBeGreaterThanOrEqual(published.length - 2)
      expect(stack.length).toBeLessThanOrEqual(published.length + 2)
      expect(stack[0]).toBe(published[0])
    })
  }

  it('signs taproot with the BIP-86 tweak: the same randomness gives the same bytes, another gives another, and both verify', () => {
    const row = vectors.messages.simple.find((entry) => entry.type === 'p2tr')
    expect(row).toBeDefined()
    if (row === undefined) return
    const message = text.encode(row.message)
    const key = privateKeyOfWif(row.privateKeysWif[0] ?? '')
    const script = scriptOf(row.address)
    const first = signSimple(message, key, script, new Uint8Array(32))
    const again = signSimple(message, key, script, new Uint8Array(32))
    const other = signSimple(message, key, script, new Uint8Array(32).fill(7))
    expect(first).not.toBeNull()
    expect(hex.encode(first ?? new Uint8Array())).toBe(hex.encode(again ?? new Uint8Array(1)))
    expect(hex.encode(first ?? new Uint8Array())).not.toBe(hex.encode(other ?? new Uint8Array()))
    expect(first?.length).toBe(66)
    for (const stack of [first, other]) expect(stack !== null && verifySimple(row.address, message, stack)).toBe(true)
  })

  it('reproduces a published p2wpkh signature byte for byte, because ECDSA here is deterministic', () => {
    const row = vectors.messages.simple.find((entry) => entry.type === 'p2wpkh')
    expect(row).toBeDefined()
    if (row === undefined) return
    const message = text.encode(row.message)
    const stack = signSimple(message, privateKeyOfWif(row.privateKeysWif[0] ?? ''), scriptOf(row.address))
    const published = row.signatures.map((signature) => hex.encode(base64.decode(signature.replace(/^smp/, ''))))
    expect(published).toContain(hex.encode(stack ?? new Uint8Array()))
  })
})

describe('what a verifier refuses', () => {
  for (const row of vectors.messages.invalid) {
    it(`refuses: ${row.description}`, () => {
      expect(verifySimple(row.address, text.encode(row.message), row.signature)).toBe(false)
    })
  }

  const row = vectors.messages.simple[0]
  const good = row?.signatures[0] ?? ''
  const address = row?.address ?? ''
  const message = text.encode(row?.message ?? '')

  it('refuses a signature of another address, another message and an altered byte', () => {
    expect(verifySimple('bc1qw508d6qejxtdg4y5r3zarvary0c5xw7kv8f3t4', message, good)).toBe(false)
    expect(verifySimple(address, text.encode('x'), good)).toBe(false)
    const bytes = base64.decode(good.replace(/^smp/, ''))
    const flipped = Uint8Array.from(bytes)
    flipped[10] = (flipped[10] ?? 0) ^ 1
    expect(verifySimple(address, message, flipped)).toBe(false)
  })

  it('refuses bytes that are not exactly one witness stack', () => {
    const bytes = base64.decode(good.replace(/^smp/, ''))
    expect(verifySimple(address, message, new Uint8Array())).toBe(false)
    expect(verifySimple(address, message, concatBytes(bytes, Uint8Array.of(0)))).toBe(false)
    expect(verifySimple(address, message, bytes.subarray(0, bytes.length - 1))).toBe(false)
    expect(verifySimple(address, message, new Uint8Array(5000))).toBe(false)
  })

  it('refuses an address it cannot sign for and one that does not decode', () => {
    expect(verifySimple('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2', message, good)).toBe(false)
    expect(verifySimple('nonsense', message, good)).toBe(false)
    expect(signSimple(message, new Uint8Array(32).fill(1), scriptOf('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'))).toBeNull()
    expect(scriptKind(scriptOf('1BvBMSEYstWetqTFn5Au4m4GFg7xJaNVN2'))).toBe('p2pkh')
  })

  it('refuses a taproot signature with the default type spelled out, and one with a type it does not allow', () => {
    const taproot = vectors.messages.simple.find((entry) => entry.type === 'p2tr')
    if (taproot === undefined) throw new Error('the table has a taproot row')
    const stack = base64.decode((taproot.signatures[0] ?? '').replace(/^smp/, ''))
    const message = text.encode(taproot.message)
    expect(verifySimple(taproot.address, message, stack)).toBe(true)
    const signature = stack.subarray(2)
    const withType = (type: number): Uint8Array => concatBytes(Uint8Array.of(1, 65), concatBytes(signature, Uint8Array.of(type)))
    expect(verifySimple(taproot.address, message, withType(0))).toBe(false)
    expect(verifySimple(taproot.address, message, withType(2))).toBe(false)
  })
})

function concatBytes (a: Uint8Array, b: Uint8Array): Uint8Array {
  const out = new Uint8Array(a.length + b.length)
  out.set(a)
  out.set(b, a.length)
  return out
}
