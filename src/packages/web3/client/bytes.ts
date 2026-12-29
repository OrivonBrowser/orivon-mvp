// Byte helpers shared by the web3 client's pure modules: hex with an optional 0x, strict UTF-8 and the one join they need.

import { bytesToHex, concatBytes, hexToBytes } from '@noble/hashes/utils.js'

const encoder = new TextEncoder()
const strict = new TextDecoder('utf-8', { fatal: true })

export const toHex = (bytes: Uint8Array): string => bytesToHex(bytes)

/** Whole bytes of hexadecimal in any case, with or without a leading 0x. Throws on anything else. */
export function fromHex (hex: string): Uint8Array {
  return hexToBytes(hex.startsWith('0x') ? hex.slice(2) : hex)
}

export const concat = (...parts: readonly Uint8Array[]): Uint8Array => concatBytes(...parts)

export const utf8 = (text: string): Uint8Array => encoder.encode(text)

/** The text of UTF-8 bytes, or null when they are not UTF-8. */
export function strictText (bytes: Uint8Array): string | null {
  try {
    return strict.decode(bytes)
  } catch {
    return null
  }
}
