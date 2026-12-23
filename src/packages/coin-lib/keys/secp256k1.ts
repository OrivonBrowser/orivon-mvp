// secp256k1 signatures and public keys. Every signature takes a 32-byte digest and nothing longer.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'

export const DIGEST_BYTES = 32

/** The words an Account's descriptors use for the two algorithms a key signs with. */
export const ECDSA_SCHEME = 'secp256k1-ecdsa'
export const SCHNORR_SCHEME = 'secp256k1-schnorr'

/** The length of a public key in the form each scheme gives it: compressed for ECDSA, x-only for Schnorr. */
const PUBLIC_KEY_BYTES: Readonly<Record<string, number>> = { [ECDSA_SCHEME]: 33, [SCHNORR_SCHEME]: 32 }

export interface EcdsaSignature {
  /** r then s, 32 bytes each, with s in the lower half of the group order. */
  readonly compact: Uint8Array
  /** Which of the two points with this r the key is: v = 27 + recovery for a legacy signature, 35 + 2 * chainId + recovery under EIP-155, and the yParity of a typed transaction. */
  readonly recovery: 0 | 1
}

function bytesOf (value: unknown, length: number, what: string): Uint8Array {
  if (!(value instanceof Uint8Array) || value.length !== length) throw new TypeError(`${what} must be exactly ${String(length)} bytes`)
  return value
}

/**
 * The library cuts a longer message to its leftmost 256 bits before signing, so a caller that forgot to hash would let
 * a page choose a message whose first 32 bytes are another request's digest. Only a digest is accepted here.
 */
const digestOf = (digest: unknown): Uint8Array => bytesOf(digest, DIGEST_BYTES, 'a digest')
const keyOf = (privateKey: unknown): Uint8Array => bytesOf(privateKey, 32, 'a private key')

/** Deterministic (RFC 6979) ECDSA with a low s, over a digest the caller has already hashed. */
export function signEcdsa (digest: Uint8Array, privateKey: Uint8Array): EcdsaSignature {
  const signature = secp256k1.sign(digestOf(digest), keyOf(privateKey), { lowS: true, prehash: false })
  if (signature.recovery !== 0 && signature.recovery !== 1) throw new RangeError('the signature has no one-bit recovery id')
  return { compact: signature.toCompactRawBytes(), recovery: signature.recovery }
}

/** BIP-340 over a 32-byte message. `auxRand` is 32 bytes of randomness, drawn afresh when not given. */
export function signSchnorr (digest: Uint8Array, privateKey: Uint8Array, auxRand?: Uint8Array): Uint8Array {
  return schnorr.sign(digestOf(digest), keyOf(privateKey), auxRand === undefined ? undefined : bytesOf(auxRand, 32, 'auxiliary randomness'))
}

/** The 33-byte compressed public key. */
export function compressedPublicKey (privateKey: Uint8Array): Uint8Array {
  return secp256k1.getPublicKey(keyOf(privateKey), true)
}

/** The 32-byte x-only public key of BIP-340 and BIP-341. */
export function xOnlyPublicKey (privateKey: Uint8Array): Uint8Array {
  return schnorr.getPublicKey(keyOf(privateKey))
}

/** Whether the browser can read a public key of `scheme`, which is what it needs to hold an Account to the key it first gave. */
export const isKeyScheme = (scheme: unknown): scheme is string => typeof scheme === 'string' && Object.hasOwn(PUBLIC_KEY_BYTES, scheme)

/** Whether `key` is a public key of `scheme`: the right length and a point on the curve. */
export function isPublicKey (scheme: string, key: unknown): key is Uint8Array {
  if (!isKeyScheme(scheme) || !(key instanceof Uint8Array) || key.length !== PUBLIC_KEY_BYTES[scheme]) return false
  try {
    if (scheme === ECDSA_SCHEME) secp256k1.ProjectivePoint.fromHex(key).assertValidity()
    else schnorr.utils.lift_x(schnorr.utils.bytesToNumberBE(key))
    return true
  } catch {
    return false
  }
}
