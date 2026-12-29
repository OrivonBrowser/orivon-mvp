import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex } from '@noble/hashes/utils.js'
import { describe, expect, it } from 'vitest'
import type { SignRequest } from '../../../../wallet/account.js'
import { compressedPublicKey, xOnlyPublicKey } from '../../keys/secp256k1.js'
import { DIGEST_ECDSA, DIGEST_ECDSA_SCHEME, DIGEST_PAYLOAD_TYPES, DIGEST_SCHNORR, DIGEST_SCHNORR_SCHEME, digestSignatureHolds } from '../../../../wallet/digest-check.js'
import { signDigestPayload, underBuiltInPath } from '../digest.js'
import { PAYLOAD_HANDLERS } from '../../../wallet/account/handlers.js'
import { PAYLOAD_TYPES, isPayloadType } from '../index.js'
import type { SigningKeys } from '../signing-keys.js'

const KEY = Uint8Array.from({ length: 32 }, (_unused, at) => at + 1)
const DIGEST = Uint8Array.from({ length: 32 }, (_unused, at) => 255 - at)

function keysFor (served: (path: string) => boolean = () => true): SigningKeys & { handed: Uint8Array[] } {
  const handed: Uint8Array[] = []
  return { fingerprint: 0, handed, privateKeyAt: (path) => { if (!served(path)) return null; const key = KEY.slice(); handed.push(key); return key } }
}

const request = (over: Partial<SignRequest>): SignRequest => ({ scheme: DIGEST_ECDSA_SCHEME, path: 'm/9\'/0\'/0\'', payloadType: DIGEST_ECDSA, payload: DIGEST, context: {}, ...over }) as SignRequest

describe('the digest payloads', () => {
  it('are payload types an Account may sign, and have a handler each', () => {
    for (const type of DIGEST_PAYLOAD_TYPES) {
      expect(isPayloadType(type)).toBe(true)
      expect(PAYLOAD_HANDLERS.get(type)).toBe(signDigestPayload)
    }
  })

  it('sign 32 bytes with ECDSA as r, s and the recovery id, which recovers the key', async () => {
    const outcome = await signDigestPayload(request({}), keysFor())
    expect(outcome.ok).toBe(true)
    const signature = outcome.ok ? outcome.signature : new Uint8Array()
    expect(signature).toHaveLength(65)
    const recovered = secp256k1.Signature.fromCompact(signature.slice(0, 64)).addRecoveryBit(signature[64] ?? 9).recoverPublicKey(DIGEST)
    expect(bytesToHex(recovered.toRawBytes(true))).toBe(bytesToHex(compressedPublicKey(KEY)))
    expect(secp256k1.verify(signature.slice(0, 64), DIGEST, compressedPublicKey(KEY), { prehash: false, lowS: true })).toBe(true)
  })

  it('sign 32 bytes with BIP-340 Schnorr', async () => {
    const outcome = await signDigestPayload(request({ scheme: DIGEST_SCHNORR_SCHEME, payloadType: DIGEST_SCHNORR }), keysFor())
    const signature = outcome.ok ? outcome.signature : new Uint8Array()
    expect(signature).toHaveLength(64)
    expect(schnorr.verify(signature, DIGEST, xOnlyPublicKey(KEY))).toBe(true)
  })

  it('zero the key they were handed, on success and on a refusal after the path', async () => {
    const keys = keysFor()
    await signDigestPayload(request({}), keys)
    expect(keys.handed).toHaveLength(1)
    expect(keys.handed[0]?.every((byte) => byte === 0)).toBe(true)
  })

  it('refuse a scheme that is not the type\'s, a payload that is not 32 bytes and an unknown type, without a key', async () => {
    const keys = keysFor()
    expect(await signDigestPayload(request({ scheme: DIGEST_SCHNORR_SCHEME }), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(await signDigestPayload(request({ scheme: DIGEST_ECDSA_SCHEME, payloadType: DIGEST_SCHNORR }), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(await signDigestPayload(request({ payloadType: 'eth-personal-message' }), keys)).toEqual({ ok: false, reason: 'unsupported' })
    expect(await signDigestPayload(request({ payload: new Uint8Array(31) }), keys)).toEqual({ ok: false, reason: 'failed', detail: 'not-a-digest' })
    expect(await signDigestPayload(request({ payload: new Uint8Array(33) }), keys)).toEqual({ ok: false, reason: 'failed', detail: 'not-a-digest' })
    expect(keys.handed).toEqual([])
  })

  it('answer path-not-served when the account has no key there', async () => {
    expect(await signDigestPayload(request({}), keysFor(() => false))).toEqual({ ok: false, reason: 'path-not-served' })
  })
})

describe('the paths a digest is refused under', () => {
  it.each([
    'm/44\'/60\'/0\'/0/0', 'm/44\'/60\'', 'm/44\'/60\'/7\'/1/9',
    'm/44\'/1237\'/0\'/0/0', 'm/44\'/1237\'',
    'm/84\'/0\'/0\'/0/0', 'm/84\'', 'm/86\'/0\'/0\'/0/0', 'm/86\'/1\'',
    'm/84h/0h/0h/0/0', 'm/44\'/60\'/0\'/0/0/',
    'M/84\'', 'not a path', '', 'm/044\'/60\'', 'm/2147483648',
    'm/44\'/0\'/0\'', 'm/44\'/0\'/0\'/0/0', 'm/44\'/1\'/2\'/1/9', 'm/49\'/0\'/0\'', 'm/49\'/0\'/0\'/0/0', 'm/49\'/1\'/0\'/0/0'
  ])('refuses %s', async (path) => {
    const keys = keysFor()
    expect(underBuiltInPath(path)).toBe(true)
    expect(await signDigestPayload(request({ path }), keys)).toMatchObject({ ok: false, reason: 'path-not-served' })
    expect(await signDigestPayload(request({ path, scheme: DIGEST_SCHNORR_SCHEME, payloadType: DIGEST_SCHNORR }), keys)).toMatchObject({ ok: false, reason: 'path-not-served' })
    expect(keys.handed).toEqual([])
  })

  it.each(['m/9\'', 'm/44\'/61\'/0\'', 'm/44\'/2\'/0\'/0/0', 'm/44/60/0', 'm/44/0/0/0/0', 'm/84/0', 'm/1\'/84\'', 'm/49\'/2\'/0\'/0/0', 'm/49/0/0/0/0', 'm/0\'/44\'/60\'', 'm/0\'/44\'/0\'/0/0'])('serves %s', async (path) => {
    expect(underBuiltInPath(path)).toBe(false)
    expect((await signDigestPayload(request({ path }), keysFor())).ok).toBe(true)
  })
})

describe('the payload handlers', () => {
  it('cover exactly the payload types the Account lists', () => {
    expect([...PAYLOAD_HANDLERS.keys()].sort()).toEqual([...PAYLOAD_TYPES].sort())
  })

  it('find nothing for a name an object would inherit', () => {
    expect(PAYLOAD_HANDLERS.get('constructor')).toBeUndefined()
    expect(PAYLOAD_HANDLERS.get('__proto__')).toBeUndefined()
  })
})

describe('the check of an answer to a digest request', () => {
  const OTHER = Uint8Array.from({ length: 32 }, (_unused, at) => at + 90)
  const ecdsa = request({})
  const schnorrRequest = request({ scheme: DIGEST_SCHNORR_SCHEME, payloadType: DIGEST_SCHNORR })
  const answerTo = async (asked: SignRequest, key: Uint8Array = KEY): Promise<Uint8Array> => {
    const outcome = await signDigestPayload(asked, { fingerprint: 0, privateKeyAt: () => key.slice() })
    if (!outcome.ok) throw new Error(`could not sign: ${outcome.reason}`)
    return outcome.signature
  }

  it('holds for the signature of the digest by the key that was read, ECDSA and Schnorr alike', async () => {
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), await answerTo(ecdsa))).toBe(true)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(KEY), await answerTo(schnorrRequest))).toBe(true)
  })

  it('refuses a signature by another key, of another digest, or that was changed', async () => {
    const signature = await answerTo(ecdsa)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(OTHER), signature)).toBe(false)
    expect(digestSignatureHolds({ ...ecdsa, payload: DIGEST.map((byte) => byte ^ 1) }, compressedPublicKey(KEY), signature)).toBe(false)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), signature.map((byte, at) => at === 3 ? byte ^ 1 : byte))).toBe(false)
    const schnorrSignature = await answerTo(schnorrRequest)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(OTHER), schnorrSignature)).toBe(false)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(KEY), schnorrSignature.map((byte, at) => at === 3 ? byte ^ 1 : byte))).toBe(false)
  })

  it('refuses an answer that is not the length of the scheme, whatever it carries: nothing else of what an Account holds may pass through a signature', async () => {
    const signature = await answerTo(ecdsa)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), signature.slice(0, 64))).toBe(false)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), new Uint8Array([...signature, 0]))).toBe(false)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), new Uint8Array(256 * 1024))).toBe(false)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), new Uint8Array())).toBe(false)
    const schnorrSignature = await answerTo(schnorrRequest)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(KEY), new Uint8Array([...schnorrSignature, 1]))).toBe(false)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(KEY), schnorrSignature.slice(0, 63))).toBe(false)
  })

  it('refuses a recovery id that is neither 0 nor 1, and an ECDSA signature given for a Schnorr request or the other way', async () => {
    const signature = await answerTo(ecdsa)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), signature.map((byte, at) => at === 64 ? 27 : byte))).toBe(false)
    expect(digestSignatureHolds(schnorrRequest, xOnlyPublicKey(KEY), signature)).toBe(false)
    expect(digestSignatureHolds(ecdsa, compressedPublicKey(KEY), await answerTo(schnorrRequest))).toBe(false)
  })

  it('refuses a request that is not a digest of its scheme and a type that is not a digest at all', async () => {
    const signature = await answerTo(ecdsa)
    expect(digestSignatureHolds({ ...ecdsa, scheme: DIGEST_SCHNORR_SCHEME }, compressedPublicKey(KEY), signature)).toBe(false)
    expect(digestSignatureHolds({ ...ecdsa, payload: new Uint8Array(31) }, compressedPublicKey(KEY), signature)).toBe(false)
    expect(digestSignatureHolds({ ...ecdsa, payloadType: 'eth-personal-message' }, compressedPublicKey(KEY), signature)).toBe(false)
  })
})
