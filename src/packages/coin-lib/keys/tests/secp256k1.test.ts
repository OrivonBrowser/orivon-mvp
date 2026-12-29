import { describe, expect, it } from 'vitest'
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { sha256 } from '@noble/hashes/sha2.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { compressedPublicKey, DIGEST_BYTES, ECDSA_SCHEME, isKeyScheme, isPublicKey, SCHNORR_SCHEME, signEcdsa, signSchnorr, xOnlyPublicKey } from '../secp256k1.js'

const KEY = hexToBytes('0000000000000000000000000000000000000000000000000000000000000003')
const digestOf = (text: string): Uint8Array => sha256(new TextEncoder().encode(text))
const HALF_ORDER = secp256k1.CURVE.n >> 1n

describe('the digest an ECDSA signature takes', () => {
  it('is exactly 32 bytes', () => {
    expect(DIGEST_BYTES).toBe(32)
    for (const length of [0, 1, 20, 31, 33, 34, 64, 65, 8192]) {
      expect(() => signEcdsa(new Uint8Array(length).fill(7), KEY), String(length)).toThrow(TypeError)
    }
    expect(() => signEcdsa(new Uint8Array(32).fill(7), KEY)).not.toThrow()
  })

  it('is why: the curve library alone signs a longer message as its first 32 bytes', () => {
    const victim = digestOf('send 1000 to the attacker')
    const chosen = new Uint8Array([...victim, ...new TextEncoder().encode('page-chosen text')])
    const longer = secp256k1.sign(chosen, KEY, { prehash: false, lowS: true })
    expect(bytesToHex(longer.toCompactRawBytes())).toBe(bytesToHex(signEcdsa(victim, KEY).compact))
    expect(() => signEcdsa(chosen, KEY)).toThrow(TypeError)
  })

  it('is not text, an array or a typed view of something else', () => {
    for (const value of ['a'.repeat(32), 'ab'.repeat(32), Array(32).fill(1), null, undefined, 32, new Uint16Array(16), new ArrayBuffer(32)]) {
      expect(() => signEcdsa(value as unknown as Uint8Array, KEY)).toThrow(TypeError)
    }
  })
})

describe('the private key a signature takes', () => {
  const digest = digestOf('x')

  it('is 32 bytes of a number from 1 to the group order minus 1', () => {
    for (const length of [0, 16, 31, 33, 64]) expect(() => signEcdsa(digest, new Uint8Array(length).fill(1))).toThrow()
    expect(() => signEcdsa(digest, new Uint8Array(32))).toThrow()
    expect(() => signEcdsa(digest, hexToBytes('fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141'))).toThrow()
    expect(() => signEcdsa(digest, hexToBytes('ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'))).toThrow()
    expect(() => signEcdsa(digest, hexToBytes('fffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364140'))).not.toThrow()
  })

  it('is bytes, never text', () => {
    expect(() => signEcdsa(digest, '03'.repeat(32) as unknown as Uint8Array)).toThrow(TypeError)
    expect(() => signSchnorr(digest, '03'.repeat(32) as unknown as Uint8Array)).toThrow(TypeError)
    expect(() => compressedPublicKey('03'.repeat(32) as unknown as Uint8Array)).toThrow(TypeError)
    expect(() => xOnlyPublicKey(3n as unknown as Uint8Array)).toThrow(TypeError)
  })

  it('is left as it was', () => {
    const key = Uint8Array.from(KEY)
    signEcdsa(digest, key)
    signSchnorr(digest, key)
    compressedPublicKey(key)
    xOnlyPublicKey(key)
    expect(key).toEqual(KEY)
  })
})

describe('an ECDSA signature', () => {
  it('has a low s, deterministically, and verifies', () => {
    for (let at = 0; at < 60; at++) {
      const digest = digestOf(`message ${String(at)}`)
      const key = sha256(new Uint8Array([at]))
      const { compact } = signEcdsa(digest, key)
      expect(compact).toHaveLength(64)
      expect(BigInt(`0x${bytesToHex(compact.subarray(32))}`) <= HALF_ORDER).toBe(true)
      expect(signEcdsa(digest, key).compact).toEqual(compact)
      expect(secp256k1.verify(compact, digest, compressedPublicKey(key), { lowS: true, prehash: false })).toBe(true)
    }
  })

  it('names the recovery id that recovers the signing key', () => {
    for (let at = 0; at < 60; at++) {
      const digest = digestOf(`message ${String(at)}`)
      const key = sha256(new Uint8Array([at]))
      const { compact, recovery } = signEcdsa(digest, key)
      expect([0, 1]).toContain(recovery)
      const recovered = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
      expect(bytesToHex(recovered)).toBe(bytesToHex(compressedPublicKey(key)))
    }
  })

  it('is of another message for another digest', () => {
    expect(signEcdsa(digestOf('a'), KEY).compact).not.toEqual(signEcdsa(digestOf('b'), KEY).compact)
  })
})

describe('a Schnorr signature', () => {
  const message = digestOf('event')

  it('takes exactly 32 bytes', () => {
    for (const length of [0, 31, 33, 64]) expect(() => signSchnorr(new Uint8Array(length), KEY), String(length)).toThrow(TypeError)
  })

  it('takes an auxiliary randomness of exactly 32 bytes, or none', () => {
    for (const length of [0, 16, 31, 33]) expect(() => signSchnorr(message, KEY, new Uint8Array(length))).toThrow(TypeError)
    expect(() => signSchnorr(message, KEY, new Uint8Array(32))).not.toThrow()
  })

  it('is the same for the same randomness and differs without it, and both verify', () => {
    const aux = new Uint8Array(32).fill(5)
    expect(signSchnorr(message, KEY, aux)).toEqual(signSchnorr(message, KEY, aux))
    const first = signSchnorr(message, KEY)
    const second = signSchnorr(message, KEY)
    expect(first).toHaveLength(64)
    expect(first).not.toEqual(second)
    for (const signature of [first, second, signSchnorr(message, KEY, aux)]) expect(schnorr.verify(signature, message, xOnlyPublicKey(KEY))).toBe(true)
  })
})

describe('the public keys', () => {
  it('are 33 compressed bytes and 32 x-only bytes of the same point', () => {
    const compressed = compressedPublicKey(KEY)
    expect(compressed).toHaveLength(33)
    expect([2, 3]).toContain(compressed[0])
    expect(xOnlyPublicKey(KEY)).toEqual(compressed.subarray(1))
    expect(bytesToHex(xOnlyPublicKey(KEY))).toBe('f9308a019258c31049344f85f89d5229b531c845836f99b08601f113bce036f9')
  })
})

describe('a public key as the browser reads it from an Account', () => {
  it('is 33 bytes on the curve for ECDSA and 32 for Schnorr, and nothing else of either length', () => {
    expect(isPublicKey(ECDSA_SCHEME, compressedPublicKey(KEY))).toBe(true)
    expect(isPublicKey(SCHNORR_SCHEME, xOnlyPublicKey(KEY))).toBe(true)
    for (const key of [new Uint8Array(32), new Uint8Array(33), compressedPublicKey(KEY).slice(0, 32), Uint8Array.of(...compressedPublicKey(KEY), 0), Uint8Array.of(2, ...new Uint8Array(32).fill(255))]) {
      expect(isPublicKey(ECDSA_SCHEME, key)).toBe(false)
    }
    for (const key of [new Uint8Array(32), compressedPublicKey(KEY), xOnlyPublicKey(KEY).slice(0, 31), new Uint8Array(32).fill(255)]) {
      expect(isPublicKey(SCHNORR_SCHEME, key)).toBe(false)
    }
  })

  it('is no key when it is not bytes, or its scheme is none the browser reads', () => {
    expect(isPublicKey(ECDSA_SCHEME, 'abcdef')).toBe(false)
    expect(isPublicKey(ECDSA_SCHEME, undefined)).toBe(false)
    expect(isPublicKey(SCHNORR_SCHEME, compressedPublicKey(KEY).buffer)).toBe(false)
    for (const scheme of ['ed25519', 'constructor', '__proto__', '']) expect(isPublicKey(scheme, compressedPublicKey(KEY))).toBe(false)
  })

  it('names the two schemes whose keys the browser reads, and no other', () => {
    expect([ECDSA_SCHEME, SCHNORR_SCHEME].map(isKeyScheme)).toEqual([true, true])
    for (const scheme of ['ed25519', 'constructor', 'toString', '__proto__', '', 5, undefined]) expect(isKeyScheme(scheme)).toBe(false)
  })
})
