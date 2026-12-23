// The signing step of an Ethereum payload, kept apart from the readers in eth.ts so the code that only reads payloads
// (the decoder, the Crypto) never has the key layer in its import graph.
import { concatBytes } from '@noble/hashes/utils.js'
import { signEcdsa } from '../keys/secp256k1.js'
import { ethDigest } from './eth.js'

/** The signature of a payload under `privateKey`, 65 bytes, or null when the payload is refused. */
export function signEthPayload (type: string, payload: Uint8Array, privateKey: Uint8Array): Uint8Array | null {
  const digest = ethDigest(type, payload)
  if (digest === null) return null
  const signature = signEcdsa(digest, privateKey)
  return concatBytes(signature.compact, Uint8Array.of(signature.recovery))
}
