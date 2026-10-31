import { describe, expect, it } from 'vitest'
import table from '../key-vectors.json'
import { walletMismatches, type VectorTable } from './vector-rows.js'

const vectors = table as unknown as VectorTable

/** The same table with one character of one field of one row changed. */
function mutated (section: keyof VectorTable, field: string): VectorTable {
  const copy = structuredClone(vectors)
  const row = copy[section][0] as unknown as Record<string, string>
  const value = row[field] ?? ''
  row[field] = `${value.slice(0, -1)}${value.endsWith('1') ? '2' : '1'}`
  return copy
}

describe('published key vectors', () => {
  it('are reproduced in every row by the wallet code', () => {
    expect(walletMismatches(vectors)).toEqual([])
  })

  it('cover each published source and kind of row', () => {
    expect(vectors.phrases.filter((row) => row.wordlist === 'english')).toHaveLength(24)
    expect(new Set(vectors.phrases.map((row) => row.entropy.length / 2))).toEqual(new Set([16, 24, 32]))
    expect(vectors.derivations.filter((row) => row.source.startsWith('BIP-32 test vector'))).toHaveLength(17)
    expect(vectors.derivations.filter((row) => row.source.startsWith('BIP-84'))).toHaveLength(5)
    expect(vectors.derivations.filter((row) => row.source.startsWith('BIP-86'))).toHaveLength(5)
    expect(vectors.derivations.filter((row) => row.source.startsWith('NIP-06'))).toHaveLength(2)
    expect(vectors.derivations.filter((row) => row.address !== undefined)).toHaveLength(3)
    expect(vectors.schnorr).toHaveLength(4)
    expect(vectors.ecdsa).toHaveLength(6)
  })

  it('keep a published row whose phrase and passphrase both change under NFKD', () => {
    const changing = vectors.phrases.filter((row) => row.phrase.normalize('NFKD') !== row.phrase && row.passphrase.normalize('NFKD') !== row.passphrase)
    expect(changing.length).toBeGreaterThanOrEqual(1)
  })

  it('keep the hardened index at the top of its range and a private key with a leading zero byte', () => {
    expect(vectors.derivations.some((row) => row.path.includes('/2147483647\''))).toBe(true)
    expect(vectors.derivations.some((row) => row.source.startsWith('BIP-32 test vector 3'))).toBe(true)
  })

  const mutations: ReadonlyArray<readonly [keyof VectorTable, string]> = [
    ['phrases', 'seed'],
    ['phrases', 'phrase'],
    ['phrases', 'entropy'],
    ['phrases', 'rootExtendedPrivate'],
    ['derivations', 'extendedPrivate'],
    ['derivations', 'extendedPublic'],
    ['schnorr', 'signature'],
    ['schnorr', 'publicKey'],
    ['ecdsa', 'signature']
  ]
  for (const [section, field] of mutations) {
    it(`fail on a changed ${field} of a ${section} row`, () => {
      expect(walletMismatches(mutated(section, field)).length).toBeGreaterThan(0)
    })
  }

  it('fail on a changed key of a row that publishes one', () => {
    const copy = structuredClone(vectors)
    const nip = copy.derivations.find((row) => row.source.startsWith('NIP-06')) as unknown as Record<string, string>
    nip.privateKey = `${(nip.privateKey ?? '').slice(0, -1)}0`
    const wif = copy.derivations.find((row) => row.privateKeyWif !== undefined) as unknown as Record<string, string>
    wif.publicKey = `${(wif.publicKey ?? '').slice(0, -1)}0`
    const address = copy.derivations.find((row) => row.address !== undefined) as unknown as Record<string, string>
    address.address = (address.address ?? '').toLowerCase()
    expect(walletMismatches(copy).length).toBeGreaterThanOrEqual(3)
  })
})
