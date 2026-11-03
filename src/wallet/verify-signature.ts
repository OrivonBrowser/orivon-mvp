// Whether a signature an Account returned is a signature of the payload the browser sent, by the key the browser first read for the path.
// The digest is computed here from the payload and the type the browser sent, never taken from the reply, and the key is the one
// `accountGetKey` gave when the site's address was derived, so an Account that answers a fresh key with a matching signature is
// refused. A payload type with no reading here (a PSBT, for one) is `unverifiable`, which the caller refuses rather than passes on.
import { schnorr, secp256k1 } from '@noble/curves/secp256k1'
import { decodeAddress, scriptKind, scriptOfKey } from './btc/btc-address.js'
import { verifySimple } from './btc/bip322.js'
import { readMessagePayload } from './btc/message-frame.js'
import { DIGEST_BYTES } from './keys/secp256k1.js'
import { DIGEST_ECDSA, DIGEST_SCHNORR } from './sign-payloads/digest.js'
import { ethDigest, isEthPayloadType } from './sign-payloads/eth.js'
import { BTC_BIP322 } from './sign-payloads/btc.js'
import { NOSTR_EVENT, nostrEventDigest } from './sign-payloads/nostr.js'

export const ECDSA_SCHEME = 'secp256k1-ecdsa'
export const SCHNORR_SCHEME = 'secp256k1-schnorr'

/** The length of a public key in the form each scheme gives it: compressed for ECDSA, x-only for Schnorr. */
export const PUBLIC_KEY_BYTES: Readonly<Record<string, number>> = { [ECDSA_SCHEME]: 33, [SCHNORR_SCHEME]: 32 }
/** The length of a signature of each scheme: r, s and the recovery id for ECDSA, BIP-340 for Schnorr. */
export const SIGNATURE_BYTES: Readonly<Record<string, number>> = { [ECDSA_SCHEME]: 65, [SCHNORR_SCHEME]: 64 }

export type Verdict = 'valid' | 'invalid' | 'unverifiable'

export interface VerifyInput {
  readonly scheme: string
  readonly payloadType: string
  readonly payload: Uint8Array
  readonly publicKey: Uint8Array
  readonly signature: Uint8Array
}

/** Whether `key` is a public key of `scheme`: the right length and a point on the curve. */
export function isPublicKey (scheme: string, key: unknown): key is Uint8Array {
  if (!(key instanceof Uint8Array) || key.length !== PUBLIC_KEY_BYTES[scheme]) return false
  try {
    if (scheme === ECDSA_SCHEME) secp256k1.ProjectivePoint.fromHex(key).assertValidity()
    else schnorr.utils.lift_x(schnorr.utils.bytesToNumberBE(key))
    return true
  } catch {
    return false
  }
}

function verifyEcdsa (digest: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  const recovery = signature[64]
  if (signature.length !== SIGNATURE_BYTES[ECDSA_SCHEME] || (recovery !== 0 && recovery !== 1)) return false
  try {
    const compact = signature.slice(0, 64)
    if (!secp256k1.verify(compact, digest, publicKey, { prehash: false, lowS: true })) return false
    const recovered = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery).recoverPublicKey(digest).toRawBytes(true)
    return recovered.length === publicKey.length && recovered.every((byte, at) => byte === publicKey[at])
  } catch {
    return false
  }
}

function verifySchnorr (digest: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  if (signature.length !== SIGNATURE_BYTES[SCHNORR_SCHEME]) return false
  try {
    return schnorr.verify(signature, digest, publicKey)
  } catch {
    return false
  }
}

/** A BIP-322 message is for the address its payload names, which must be the one the key pays to. */
function verifyMessage (scheme: string, payload: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): boolean {
  const frame = readMessagePayload(payload)
  const decoded = frame === null ? null : decodeAddress(frame.address)
  const kind = decoded === null ? null : scriptKind(decoded.script)
  if (frame === null || decoded === null || (kind !== 'p2wpkh' && kind !== 'p2tr')) return false
  if ((kind === 'p2wpkh') !== (scheme === ECDSA_SCHEME)) return false
  // A Taproot key is given x-only; the script is made from its even-y lift, which is how the tweak reads it.
  const compressed = scheme === SCHNORR_SCHEME ? Uint8Array.of(2, ...publicKey) : publicKey
  const script = scriptOfKey(compressed, kind)
  if (script === null || script.length !== decoded.script.length || !script.every((byte, at) => byte === decoded.script[at])) return false
  return verifySimple(frame.address, frame.message, signature)
}

/** Whether a signature of this scheme over a payload of this type can be verified here. The caller asks before it lets an Account sign, so a payload it could not check is never signed. */
export function canVerify (scheme: string, payloadType: string): boolean {
  if (scheme !== ECDSA_SCHEME && scheme !== SCHNORR_SCHEME) return false
  return payloadType === NOSTR_EVENT || payloadType === DIGEST_ECDSA || payloadType === DIGEST_SCHNORR || payloadType === BTC_BIP322 || isEthPayloadType(payloadType)
}

export async function verifySignature (input: VerifyInput): Promise<Verdict> {
  const { scheme, payloadType, payload, publicKey, signature } = input
  if (!canVerify(scheme, payloadType)) return 'unverifiable'
  if (!(payload instanceof Uint8Array) || !(signature instanceof Uint8Array) || !isPublicKey(scheme, publicKey)) return 'invalid'
  const ecdsa = scheme === ECDSA_SCHEME
  let digest: Uint8Array | null
  if (payloadType === BTC_BIP322) return verifyMessage(scheme, payload, publicKey, signature) ? 'valid' : 'invalid'
  if (payloadType === NOSTR_EVENT) {
    digest = ecdsa ? null : await nostrEventDigest(payload, publicKey)
  } else if (payloadType === DIGEST_ECDSA || payloadType === DIGEST_SCHNORR) {
    digest = (payloadType === DIGEST_ECDSA) === ecdsa && payload.length === DIGEST_BYTES ? payload : null
  } else {
    digest = ecdsa ? ethDigest(payloadType, payload) : null
  }
  if (digest === null) return 'invalid'
  return (ecdsa ? verifyEcdsa(digest, publicKey, signature) : verifySchnorr(digest, publicKey, signature)) ? 'valid' : 'invalid'
}
