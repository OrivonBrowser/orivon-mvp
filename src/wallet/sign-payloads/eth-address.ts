// Ethereum addresses as bytes and as EIP-55 text, from noble only: the signer process that signs Ethereum payloads
// imports this file, so nothing here may reach a network library.
import { secp256k1 } from '@noble/curves/secp256k1'
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

export const ADDRESS_BYTES = 20

const HEX_ADDRESS = /^0x[0-9a-fA-F]{40}$/

/** The EIP-55 spelling of a 20-byte address. */
export function toChecksumAddress (address: Uint8Array): string {
  const lower = bytesToHex(address)
  const hash = bytesToHex(keccak_256(new TextEncoder().encode(lower)))
  let out = '0x'
  for (let index = 0; index < lower.length; index += 1) {
    const char = lower.charAt(index)
    out += Number.parseInt(hash.charAt(index), 16) >= 8 ? char.toUpperCase() : char
  }
  return out
}

/**
 * The 20 bytes of an address written as 0x and 40 hexadecimal digits. A name in one case is taken as written; a name in
 * mixed case must carry its own checksum, so a mistyped digit is refused instead of paying a stranger.
 */
export function parseAddress (text: unknown): Uint8Array | null {
  if (typeof text !== 'string' || !HEX_ADDRESS.test(text)) return null
  const bytes = hexToBytes(text.slice(2))
  const digits = text.slice(2)
  const mixed = digits !== digits.toLowerCase() && digits !== digits.toUpperCase()
  return mixed && toChecksumAddress(bytes) !== text ? null : bytes
}

/** The address of a secp256k1 public key, 33 bytes compressed or 65 uncompressed; null for bytes that are not a point. */
export function addressOfPublicKey (publicKey: Uint8Array): Uint8Array | null {
  try {
    const uncompressed = secp256k1.ProjectivePoint.fromHex(publicKey).toRawBytes(false)
    return keccak_256(uncompressed.subarray(1)).subarray(12)
  } catch {
    return null
  }
}
