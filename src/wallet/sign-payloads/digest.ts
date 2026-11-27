// Signing 32 bytes that nobody decoded. It exists for a Crypto of a code this build does not know, whose own module
// reads the payload; under any path a built-in list serves it is refused, so a digest cannot stand in for a payload the
// built-in decoders would have shown the person.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { concatBytes } from '@noble/hashes/utils.js'
import type { SignRequest } from '../account.js'
import { BTC_RESERVED_KEYS } from '../btc/btc-paths.js'
import { keyListMatches, parsePath } from '../key-list.js'
import { DIGEST_BYTES, ECDSA_SCHEME, SCHNORR_SCHEME, signEcdsa, signSchnorr } from '../keys/secp256k1.js'
import type { HandlerOutcome, SigningKeys } from './signing-keys.js'

export const DIGEST_ECDSA = 'digest-ecdsa'
export const DIGEST_SCHNORR = 'digest-schnorr'
export const DIGEST_PAYLOAD_TYPES: readonly string[] = [DIGEST_ECDSA, DIGEST_SCHNORR]

export const DIGEST_ECDSA_SCHEME = ECDSA_SCHEME
export const DIGEST_SCHNORR_SCHEME = SCHNORR_SCHEME

/** The length of an answer to a digest request: ECDSA gives r, s and the recovery id, Schnorr gives BIP-340's 64 bytes. */
export const DIGEST_ECDSA_SIGNATURE_BYTES = 65
export const DIGEST_SCHNORR_SIGNATURE_BYTES = 64

/** The first segments of every path a built-in Crypto's address list derives from: Ethereum, Nostr, BIP-84 and BIP-86. Bitcoin's held-back accounts are added by `underBuiltInPath`. */
const BUILT_IN_PREFIXES: readonly (readonly number[])[] = [[44, 60], [44, 1237], [84], [86]]

/** Whether `path` is under a path a built-in list serves or a subtree Bitcoin holds back. A path that is not one of the grammar counts as under one, so it is refused too. */
export function underBuiltInPath (path: string): boolean {
  const segments = parsePath(path)
  if (segments === null) return true
  return BUILT_IN_PREFIXES.some((prefix) => prefix.every((index, at) => segments[at]?.hardened === true && segments[at]?.index === index)) || keyListMatches(BTC_RESERVED_KEYS, path)
}

/**
 * The signature over the 32 bytes of the payload: ECDSA gives 65 bytes (r, s, then the recovery id), Schnorr gives 64.
 * The key is derived only after the scheme, the payload's size and the path have passed.
 */
export function signDigestPayload (request: SignRequest, keys: SigningKeys): HandlerOutcome {
  const ecdsa = request.payloadType === DIGEST_ECDSA
  if (!ecdsa && request.payloadType !== DIGEST_SCHNORR) return { ok: false, reason: 'unsupported' }
  if (request.scheme !== (ecdsa ? DIGEST_ECDSA_SCHEME : DIGEST_SCHNORR_SCHEME)) return { ok: false, reason: 'unsupported' }
  if (request.payload.length !== DIGEST_BYTES) return { ok: false, reason: 'failed', detail: 'not-a-digest' }
  if (underBuiltInPath(request.path)) return { ok: false, reason: 'path-not-served', detail: 'built-in-path' }
  const key = keys.privateKeyAt(request.path)
  if (key === null) return { ok: false, reason: 'path-not-served' }
  try {
    if (!ecdsa) return { ok: true, signature: signSchnorr(request.payload, key) }
    const signature = signEcdsa(request.payload, key)
    return { ok: true, signature: concatBytes(signature.compact, Uint8Array.of(signature.recovery)) }
  } finally {
    key.fill(0)
  }
}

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
