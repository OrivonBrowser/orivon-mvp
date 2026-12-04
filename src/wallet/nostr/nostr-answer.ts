// The check of an Account's answer to a Nostr request, which the wallet makes of every answer whoever the Account and the Crypto are: the Schnorr signature of the event's id by the key the request was
// prepared for. Pure.
import { schnorr } from '@noble/curves/secp256k1'
import { nostrEventDigest } from '../sign-payloads/nostr.js'

/**
 * Whether an Account's answer to a Nostr request is the Schnorr signature of the event's id by the x-only `publicKey` the request was prepared for: exactly 64 bytes that verify over the id the
 * payload's event has under that key. The wallet asks it of every answer, whoever prepared the request, so an installed Crypto never sees an answer another key gave; a Crypto's `finish` asks the same.
 */
export async function nostrAnswerHolds (payload: Uint8Array, publicKey: Uint8Array, signature: Uint8Array): Promise<boolean> {
  if (!(signature instanceof Uint8Array) || signature.length !== 64) return false
  const id = await nostrEventDigest(payload, publicKey)
  try {
    return id !== null && schnorr.verify(signature, id, publicKey)
  } catch {
    return false
  }
}
