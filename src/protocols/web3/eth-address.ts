// An Ethereum address as text: the form a URL may carry, and the EIP-55 spelling an answer shows.

import { keccak_256 } from '@noble/hashes/sha3.js'
import { toHex, utf8 } from './bytes.js'

export const ZERO_ADDRESS = '0x0000000000000000000000000000000000000000'

const ADDRESS = /^0x[0-9a-fA-F]{40}$/

/** 0x and 40 hexadecimal digits in any case: a URL carries no checksum rule. */
export const isHexAddress = (text: unknown): boolean => typeof text === 'string' && ADDRESS.test(text)

/** The EIP-55 spelling of an address given in any case. */
export function toChecksumAddress (address: string): string {
  const lower = address.slice(2).toLowerCase()
  const hash = toHex(keccak_256(utf8(lower)))
  let out = '0x'
  for (let i = 0; i < lower.length; i++) out += parseInt(hash[i] ?? '0', 16) >= 8 ? (lower[i] ?? '').toUpperCase() : lower[i]
  return out
}
