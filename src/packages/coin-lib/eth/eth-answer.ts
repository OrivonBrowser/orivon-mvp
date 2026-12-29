// The check of an Account's answer to an Ethereum request, which the wallet makes of every answer whoever the Account and the Crypto are: the answer is 64 or 65 bytes, low-S, and the
// signer it recovers from the digest of the request's payload is the address the request was prepared for. Pure.
import { secp256k1 } from '@noble/curves/secp256k1'
import { bytesToHex } from '@noble/hashes/utils.js'
import type { SignRequest } from '../../../wallet/account.js'
import { addressOfPublicKey, parseAddress } from '../sign-payloads/eth-address.js'
import { ethDigest } from '../sign-payloads/eth.js'

/** The parts of a signature and the recovery bit that makes it the signature of `address` over `digest`, or null when no bit does. */
function recoveryOf (signature: Uint8Array, digest: Uint8Array, address: Uint8Array): { r: Uint8Array, s: Uint8Array, recovery: 0 | 1 } | null {
  if (!(signature instanceof Uint8Array) || (signature.length !== 64 && signature.length !== 65)) return null
  const compact = signature.subarray(0, 64)
  const given = signature[64]
  const candidates: Array<0 | 1> = given === undefined ? [0, 1] : given === 0 || given === 27 ? [0] : given === 1 || given === 28 ? [1] : []
  for (const recovery of candidates) {
    try {
      const parsed = secp256k1.Signature.fromCompact(compact).addRecoveryBit(recovery)
      if (parsed.hasHighS()) return null
      const found = addressOfPublicKey(parsed.recoverPublicKey(digest).toRawBytes(false))
      if (found !== null && bytesToHex(found) === bytesToHex(address)) return { r: compact.subarray(0, 32), s: compact.subarray(32), recovery }
    } catch {
      continue
    }
  }
  return null
}

/** The parts of `signature` when it is the signature of `address` over the digest of a payload of `type`, which is the one check of an Account's answer to an Ethereum request. */
export function ethAnswerParts (type: string, payload: Uint8Array, address: string, signature: Uint8Array): { r: Uint8Array, s: Uint8Array, recovery: 0 | 1 } | null {
  const signer = parseAddress(address)
  const digest = ethDigest(type, payload)
  return signer === null || digest === null ? null : recoveryOf(signature, digest, signer)
}

/**
 * Whether an Account's answer to an Ethereum request is the signature of the request's payload by the address the request was prepared for. The wallet asks it of every answer,
 * whoever prepared the request, so a Crypto never sees an answer another key gave.
 */
export function ethAnswerHolds (request: Pick<SignRequest, 'payloadType' | 'payload'>, address: string, signature: Uint8Array): boolean {
  return ethAnswerParts(request.payloadType, request.payload, address, signature) !== null
}
