import { describe, expect, it } from 'vitest'
import { REQUIRED_MODULES } from '../vectors.mjs'
import { FLOORS, MINIMUM, verify } from '../vectors/key-vectors.mjs'
import table from '../../../src/packages/coin-lib/keys/key-vectors.json'

type Table = Record<string, Array<Record<string, string>>>

/** The published table with one character of one field of the first row of `section` changed. */
function changed (section: string, field: string): Table {
  const copy = structuredClone(table) as unknown as Table
  const row = (copy[section] as Array<Record<string, string>>)[0] as Record<string, string>
  const value = row[field] ?? ''
  row[field] = `${value.slice(0, -1)}${value.endsWith('1') ? '2' : '1'}`
  return copy
}

describe('key-vectors.mjs', () => {
  it('reproduces every published row independently', () => {
    const result = verify()
    expect(result.failures).toEqual([])
    expect(result.rows).toBe(MINIMUM)
  })

  it('is on the list of modules that must exist, at no less than its own minimum', () => {
    expect(REQUIRED_MODULES.find(([name]) => name === 'key-vectors.mjs')?.[1]).toBeGreaterThanOrEqual(MINIMUM)
    expect(MINIMUM).toBe(FLOORS.phrases + FLOORS.derivations + FLOORS.schnorr + FLOORS.ecdsa)
  })

  const mutations: ReadonlyArray<readonly [string, string]> = [
    ['phrases', 'seed'],
    ['phrases', 'phrase'],
    ['phrases', 'entropy'],
    ['phrases', 'rootExtendedPrivate'],
    ['derivations', 'extendedPrivate'],
    ['derivations', 'extendedPublic'],
    ['schnorr', 'signature'],
    ['schnorr', 'publicKey'],
    ['ecdsa', 'signature'],
    ['ecdsa', 'nonce']
  ]
  for (const [section, field] of mutations) {
    it(`fails on a changed ${field} of a ${section} row`, () => {
      expect(verify(changed(section, field)).failures.length).toBeGreaterThan(0)
    })
  }

  it('fails on a key, an address or a signature of a row that publishes one, down to the case of a letter', () => {
    const copy = structuredClone(table) as unknown as Table
    const rows = copy.derivations as Array<Record<string, string>>
    const find = (field: string): Record<string, string> => rows.find((row) => row[field] !== undefined) as Record<string, string>
    const wif = find('privateKeyWif')
    wif.privateKeyWif = (wif.privateKeyWif ?? '').replace(/[a-z]/, (letter) => letter.toUpperCase())
    const address = find('address')
    address.address = (address.address ?? '').toLowerCase()
    const nip = find('privateKey')
    nip.privateKey = `${(nip.privateKey ?? '').slice(0, -1)}0`
    const xonly = find('xOnlyPublicKey')
    xonly.xOnlyPublicKey = `${(xonly.xOnlyPublicKey ?? '').slice(0, -1)}0`
    expect(verify(copy).failures.length).toBeGreaterThanOrEqual(4)
  })

  it('fails when a row is deleted, whatever else it reproduces', () => {
    for (const section of ['phrases', 'derivations', 'schnorr', 'ecdsa']) {
      const copy = structuredClone(table) as unknown as Table
      copy[section]?.pop()
      expect(verify(copy).failures.join('\n'), section).toMatch(/below the floor/)
    }
  })

  it('fails when no phrase and passphrase of the table change under NFKD', () => {
    const copy = structuredClone(table) as unknown as Table
    copy.phrases = (copy.phrases ?? []).filter((row) => row.wordlist !== 'japanese')
    const failures = verify(copy).failures.join('\n')
    expect(failures).toMatch(/nfkdPhrases/)
  })

  it('fails when the hardened index at the top of its range is missing', () => {
    const copy = structuredClone(table) as unknown as Table
    copy.derivations = (copy.derivations ?? []).filter((row) => !row.path?.includes("/2147483647'"))
    expect(verify(copy).failures.join('\n')).toMatch(/hardenedBoundary/)
  })
})
