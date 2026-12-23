// A 20-byte account address as bytes and as its checksummed text (EIP-55), from noble only, for the payment checks of core. The coin library spells
// its own, and its tests hold the two to the same answers.
import { keccak_256 } from '@noble/hashes/sha3.js'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'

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
