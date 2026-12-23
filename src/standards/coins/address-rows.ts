// The published rows of a coin that give a public key and the address it has: what an install holds a Crypto of the coin to through
// `addressFromKey`. `address-rows.json` holds them by code, each copied from the coin's `<code>.vectors.json` (`tests/address-rows.test.ts`
// holds the two together), so this file names no coin. Kept apart from `index.ts`, so that only what tests a Crypto loads them.

import published from './address-rows.json'

export interface AddressRow {
  readonly publicKey: Uint8Array
  readonly path: string
  /** Left out for a coin that spells a key one way. */
  readonly format?: string
  readonly address: string
}

interface Published {
  readonly publicKey: string
  readonly path: string
  readonly format?: string
  readonly address: string
}

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

const PUBLISHED: Readonly<Record<string, readonly Published[]>> = published

/** The rows of `code`, none for a code with none. */
export function addressRowsOf (code: string): readonly AddressRow[] {
  if (!Object.hasOwn(PUBLISHED, code)) return []
  return (PUBLISHED[code] as readonly Published[]).map((row) => ({ ...row, publicKey: bytesOf(row.publicKey) }))
}
