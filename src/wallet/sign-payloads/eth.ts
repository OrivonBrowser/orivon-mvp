// What an Account does with an Ethereum payload: check it, hash it as its payload type says, sign the digest.
//
// Payload: one byte naming the kind, then the body. The decoder of ETH_0_1 takes bytes alone, so the kind rides in the
// bytes, and an Account refuses a payload whose first byte is not the one its payload type names. Without that, bytes
// that read as a transfer to the decoder could be hashed as a message, or the other way round.
//   1 eth-transaction       the unsigned transaction: EIP-1559 as 0x02 and its RLP, or legacy with EIP-155 (eth-transaction.ts)
//   2 eth-personal-message  the message bytes; hashed under the EIP-191 prefix
//   3 eth-typed-data        EIP-712 typed data as UTF-8 JSON (eth-typed-data.ts)
// The reply to a signature is 65 bytes: r, s, then the recovery id, 0 or 1.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { concatBytes } from '@noble/hashes/utils.js'
import { signEcdsa } from '../keys/secp256k1.js'
import { parseUnsignedTransaction } from './eth-transaction.js'
import { readTypedData } from './eth-typed-data.js'

export const ETH_PAYLOAD_TYPES = ['eth-transaction', 'eth-personal-message', 'eth-typed-data'] as const
export type EthPayloadType = typeof ETH_PAYLOAD_TYPES[number]

export const ETH_SCHEME = 'secp256k1-ecdsa'

/** The byte that opens a payload of each type. */
export const ETH_PAYLOAD_TAGS: Readonly<Record<EthPayloadType, number>> = {
  'eth-transaction': 1,
  'eth-personal-message': 2,
  'eth-typed-data': 3
}

/** The most message bytes an Account signs as a personal message. */
export const MAX_MESSAGE_BYTES = 65_536

export function isEthPayloadType (text: string): text is EthPayloadType {
  return (ETH_PAYLOAD_TYPES as readonly string[]).includes(text)
}

/** A payload of `type` holding `body`. */
export function ethPayload (type: EthPayloadType, body: Uint8Array): Uint8Array {
  return concatBytes(Uint8Array.of(ETH_PAYLOAD_TAGS[type]), body)
}

/** The body of `payload` when its first byte is the one `type` names. */
export function ethBody (type: EthPayloadType, payload: Uint8Array): Uint8Array | null {
  return payload.length > 0 && payload[0] === ETH_PAYLOAD_TAGS[type] ? payload.subarray(1) : null
}

/** Keccak-256 of the EIP-191 version 0x45 message: the prefix, the length in decimal, the bytes. */
export function personalMessageDigest (message: Uint8Array): Uint8Array {
  return keccak_256(concatBytes(new TextEncoder().encode(`\x19Ethereum Signed Message:\n${String(message.length)}`), message))
}

/**
 * The 32 bytes to sign for a payload of `type`, or null when the payload is not a valid one of that type. A
 * transaction is hashed as the bytes it arrived in, after they have been read as exactly one transaction.
 */
export function ethDigest (type: string, payload: Uint8Array): Uint8Array | null {
  if (!isEthPayloadType(type)) return null
  const body = ethBody(type, payload)
  if (body === null) return null
  switch (type) {
    case 'eth-transaction':
      return parseUnsignedTransaction(body) === null ? null : keccak_256(body)
    case 'eth-personal-message':
      return body.length <= MAX_MESSAGE_BYTES ? personalMessageDigest(body) : null
    case 'eth-typed-data':
      return readTypedData(body)?.digest ?? null
  }
}

/** The signature of a payload under `privateKey`, 65 bytes, or null when the payload is refused. */
export function signEthPayload (type: string, payload: Uint8Array, privateKey: Uint8Array): Uint8Array | null {
  const digest = ethDigest(type, payload)
  if (digest === null) return null
  const signature = signEcdsa(digest, privateKey)
  return concatBytes(signature.compact, Uint8Array.of(signature.recovery))
}
