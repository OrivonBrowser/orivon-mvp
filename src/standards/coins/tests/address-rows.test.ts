import { describe, expect, it } from 'vitest'
import { addressRowsOf } from '../address-rows.js'
import rows from '../address-rows.json'
import btc from '../btc-0-1.vectors.json'
import eth from '../eth-0-1.vectors.json'
import nostr from '../nostr-0-1.vectors.json'
import { COIN_CODES, requiresOf } from '../index.js'

interface Vector {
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

const VECTORS: Readonly<Record<string, readonly Vector[]>> = {
  ETH_0_1: eth.messages,
  BTC_0_1: btc.addresses,
  NOSTR_0_1: [...nostr.nip06, ...nostr.nip19]
}

/** The rows the coin's published vectors give; a row that names no path is asked at the first one of the coin. */
function fromVectors (code: string): ReadonlyArray<Record<string, string>> {
  const firstPath = (requiresOf(code)?.keyList[0] ?? '').replace('{*}', "0'/0/0")
  return (VECTORS[code] ?? []).flatMap((row) => {
    const publicKey = row.publicKey ?? (row.internalKey === undefined ? row.xOnlyPublicKey ?? row.hex : `02${row.internalKey}`)
    const address = row.address ?? row.npub
    if (publicKey === undefined || address === undefined) return []
    return [{ publicKey, path: row.path ?? firstPath, ...(row.format === undefined ? {} : { format: row.format }), address }]
  })
}

describe('the address rows', () => {
  it('are the rows of each coin\'s published vectors, for every coin', () => {
    expect(Object.keys(rows)).toEqual(COIN_CODES)
    expect(rows).toEqual(Object.fromEntries(COIN_CODES.map((code) => [code, fromVectors(code)])))
  })

  it('are read with the key as bytes, and none for a code with no rows', () => {
    for (const code of COIN_CODES) expect(addressRowsOf(code).length, code).toBeGreaterThan(0)
    expect(addressRowsOf('NOSTR_0_1')[0]?.publicKey).toBeInstanceOf(Uint8Array)
    expect(addressRowsOf('XMR_0_1')).toEqual([])
    expect(addressRowsOf('constructor')).toEqual([])
  })
})
