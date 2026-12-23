// The npub of NIP-19: a public key's 32 bytes in bech32. One spelling per key.
import { bech32 } from '@scure/base'

const PREFIX = 'npub'
const KEY_BYTES = 32

/** The npub of an x-only public key, or null unless `publicKey` is 32 bytes. */
export function npubOf (publicKey: Uint8Array): string | null {
  return publicKey instanceof Uint8Array && publicKey.length === KEY_BYTES ? bech32.encodeFromBytes(PREFIX, publicKey) : null
}

/** The key of an npub, or null for anything that is not the lower case spelling of one. */
export function publicKeyOfNpub (npub: unknown): Uint8Array | null {
  if (typeof npub !== 'string' || npub.length > 90) return null
  try {
    const { prefix, bytes } = bech32.decodeToBytes(npub)
    return prefix === PREFIX && bytes.length === KEY_BYTES && npubOf(bytes) === npub ? bytes : null
  } catch {
    return null
  }
}

export const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

/** The bytes of exactly `length` bytes of lower case or upper case hexadecimal, or null. */
export function bytesOfHex (text: unknown, length: number): Uint8Array | null {
  if (typeof text !== 'string' || text.length !== length * 2 || !/^[0-9a-fA-F]*$/.test(text)) return null
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}
