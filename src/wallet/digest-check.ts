// Checking an Account's signature of 32 bytes nobody decoded, the one request the wallet judges itself: a coin a site defines was made by no Crypto, so nothing else can
// read its answer. Signing such a request is the coin library's.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import type { SignRequest } from './account.js'

export const DIGEST_ECDSA = 'digest-ecdsa'
export const DIGEST_SCHNORR = 'digest-schnorr'
export const DIGEST_PAYLOAD_TYPES: readonly string[] = [DIGEST_ECDSA, DIGEST_SCHNORR]

export const DIGEST_ECDSA_SCHEME = 'secp256k1-ecdsa'
export const DIGEST_SCHNORR_SCHEME = 'secp256k1-schnorr'

export const DIGEST_BYTES = 32

/** The length of an answer to a digest request: ECDSA gives r, s and the recovery id, Schnorr gives BIP-340's 64 bytes. */
export const DIGEST_ECDSA_SIGNATURE_BYTES = 65
export const DIGEST_SCHNORR_SIGNATURE_BYTES = 64

/** Whether an ECDSA signature of `digest` by `publicKey` (33 bytes) is exactly 65 bytes, low-S, and its recovery id names that key. */
export function ecdsaSignatureHolds (digest: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  const recovery = signature[64]
  if (signature.length !== DIGEST_ECDSA_SIGNATURE_BYTES || (recovery !== 0 && recovery !== 1)) return false
  try {
    const compact = signature.slice(0, 64)
    if (!secp256k1.verify(compact, digest, publicKey, { prehash: false, lowS: true })) return false
    const recovered = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
    return recovered.length === publicKey.length && recovered.every((byte, at) => byte === publicKey[at])
  } catch {
    return false
  }
}

/** Whether a BIP-340 signature of `digest` by the x-only `publicKey` is exactly 64 bytes and verifies. */
export function schnorrSignatureHolds (digest: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== DIGEST_SCHNORR_SIGNATURE_BYTES) return false
  try {
    return schnorr.verify(signature, digest, publicKey)
  } catch {
    return false
  }
}

/**
 * Whether `signature` is the answer an Account must give to a digest request: the signature of the request's 32 bytes by `publicKey`, the key the
 * Account gave for the path before it signed, and nothing but a signature. A site's own coin receives what an Account answers, so an answer that is
 * not exactly a signature of its scheme's length is refused whatever it carries.
 */
export function digestSignatureHolds (request: Pick<SignRequest, 'scheme' | 'payloadType' | 'payload'>, publicKey: Uint8Array, signature: Uint8Array): boolean {
  const ecdsa = request.payloadType === DIGEST_ECDSA
  if (!ecdsa && request.payloadType !== DIGEST_SCHNORR) return false
  if (request.scheme !== (ecdsa ? DIGEST_ECDSA_SCHEME : DIGEST_SCHNORR_SCHEME) || request.payload.length !== DIGEST_BYTES) return false
  if (!(publicKey instanceof Uint8Array) || !(signature instanceof Uint8Array)) return false
  return ecdsa ? ecdsaSignatureHolds(request.payload, publicKey, signature) : schnorrSignatureHolds(request.payload, publicKey, signature)
}
