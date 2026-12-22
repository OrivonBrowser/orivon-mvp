// The published rows of a coin that give a public key and the address it has, from `<code>.vectors.json`: what an install holds a Crypto of
// the coin to through `addressFromKey`. Kept apart from `index.ts`, so that only what tests a Crypto loads the vector files.

import btc from './btc-0-1.vectors.json'
import eth from './eth-0-1.vectors.json'
import nostr from './nostr-0-1.vectors.json'
import { requiresOf } from './index.js'

export interface AddressRow {
  readonly publicKey: Uint8Array
  readonly path: string
  /** Left out for a coin that spells a key one way. */
  readonly format?: string
  readonly address: string
}

interface Published {
  readonly publicKey?: string
  /** A Taproot row's internal key, x-only: the key an Account gives at the path is either compressed key of it. */
  readonly internalKey?: string
  /** A Nostr row's x-only key, as NIP-06 and NIP-19 publish it. */
  readonly xOnlyPublicKey?: string
  readonly hex?: string
  readonly path?: string
  readonly format?: string
  readonly address?: string
  readonly npub?: string
}

const bytesOf = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))

const PUBLISHED: Readonly<Record<string, readonly Published[]>> = {
  ETH_0_1: eth.messages,
  BTC_0_1: btc.addresses,
  NOSTR_0_1: [...nostr.nip06, ...nostr.nip19]
}

function rowOf (row: Published, firstPath: string): AddressRow | undefined {
  const key = row.publicKey ?? (row.internalKey === undefined ? row.xOnlyPublicKey ?? row.hex : \`02\${row.internalKey}\`)
  const address = row.address ?? row.npub
  if (key === undefined || address === undefined) return undefined
  return { publicKey: bytesOf(key), path: row.path ?? firstPath, ...(row.format === undefined ? {} : { format: row.format }), address }
}

/** The rows of \`code\`, none for a code with no vector file or coin file. */
export function addressRowsOf (code: string): readonly AddressRow[] {
  const requires = requiresOf(code)
  if (requires === undefined || !Object.hasOwn(PUBLISHED, code)) return []
  // A row that names no path is asked at the first one of the coin.
  const firstPath = (requires.keyList[0] ?? '').replace('{*}', "0'/0/0")
  return (PUBLISHED[code] as readonly Published[]).flatMap((row) => rowOf(row, firstPath) ?? [])
}
