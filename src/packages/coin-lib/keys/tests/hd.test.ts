import { afterEach, describe, expect, it, vi } from 'vitest'
import { HDKey } from '@scure/bip32'
import { bytesToHex, hexToBytes } from '@noble/hashes/utils.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { createBase58check } from '@scure/base'
import { keyListMatches } from '../../../../wallet/key-list.js'
import { READ_PATH_SPELLINGS, REFUSED_PATH_SPELLINGS } from '../../../../wallet/tests/path-spellings.js'
import { derivePrivateKey, derivePublicKey } from '../hd.js'
import table from '../key-vectors.json'
import type { VectorTable } from './vector-rows.js'

const SEED = hexToBytes('000102030405060708090a0b0c0d0e0f')
const ANY_PATH = ['m', 'm/{*}']

afterEach(() => { vi.restoreAllMocks() })

describe('one grammar for a path', () => {
  for (const spelling of REFUSED_PATH_SPELLINGS) {
    it(`refuses ${JSON.stringify(spelling.length > 40 ? `${spelling.slice(0, 24)}... (${String(spelling.length)} characters)` : spelling)} as the key lists do`, () => {
      expect(derivePrivateKey(SEED, spelling)).toBeNull()
      expect(derivePublicKey(SEED, spelling)).toBeNull()
      expect(keyListMatches(ANY_PATH, spelling)).toBe(false)
    })
  }

  for (const [spelling, segments] of READ_PATH_SPELLINGS) {
    it(`derives ${JSON.stringify(spelling.length > 40 ? `${spelling.slice(0, 24)}...` : spelling)} as the key lists read it`, () => {
      expect(keyListMatches(ANY_PATH, spelling)).toBe(true)
      expect(derivePrivateKey(SEED, spelling)).toHaveLength(32)
      expect(derivePublicKey(SEED, spelling)).toHaveLength(33)
      const stepped = segments.reduce<HDKey>((node, [index, hardened]) => node.deriveChild(hardened ? index + 0x80000000 : index), HDKey.fromMasterSeed(SEED))
      expect(bytesToHex(derivePublicKey(SEED, spelling) ?? new Uint8Array())).toBe(bytesToHex(stepped.publicKey ?? new Uint8Array()))
    })
  }

  it('does not read an index of 2^31 or more as the hardened index it aliases', () => {
    expect(derivePublicKey(SEED, 'm/44\'')).not.toBeNull()
    expect(derivePublicKey(SEED, 'm/2147483692')).toBeNull()
    expect(derivePublicKey(SEED, 'm/044\'')).toBeNull()
    expect(derivePublicKey(SEED, 'm/44\'')).not.toEqual(derivePublicKey(SEED, 'm/44'))
  })

  it('derives at the largest depth and not past it', () => {
    expect(derivePublicKey(SEED, `m${'/0'.repeat(255)}`)).not.toBeNull()
    expect(derivePublicKey(SEED, `m${'/0'.repeat(256)}`)).toBeNull()
  })
})

describe('what comes back', () => {
  it('is a private key of 32 bytes, with a leading zero byte kept', () => {
    const rows = (table as unknown as VectorTable).derivations.filter((row) => (row.source.startsWith('BIP-32 test vector 3') && row.path === 'm') || (row.source.startsWith('BIP-32 test vector 4') && row.path === 'm/0\''))
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const published = createBase58check(sha256).decode(row.extendedPrivate ?? '').subarray(46, 78)
      const key = derivePrivateKey(hexToBytes(row.seed ?? ''), row.path)
      expect(published[0]).toBe(0)
      expect(key).toHaveLength(32)
      expect(bytesToHex(key ?? new Uint8Array())).toBe(bytesToHex(published))
    }
  })

  it('is a compressed public key and nothing else: no chain code, no extended key', () => {
    const key = derivePublicKey(SEED, 'm/0\'/1')
    expect(key).toHaveLength(33)
    expect([2, 3]).toContain(key?.[0])
    expect(key).toBeInstanceOf(Uint8Array)
  })

  it('is a copy the caller can zero without changing the next answer', () => {
    const first = derivePrivateKey(SEED, 'm/0\'/1')
    const second = derivePrivateKey(SEED, 'm/0\'/1')
    first?.fill(0)
    expect(first).toEqual(new Uint8Array(32))
    expect(second).not.toEqual(new Uint8Array(32))
    expect(derivePrivateKey(SEED, 'm/0\'/1')).toEqual(second)
  })

  it('leaves the seed as it was', () => {
    const seed = Uint8Array.from(SEED)
    derivePrivateKey(seed, 'm/44\'/60\'/0\'/0/0')
    expect(seed).toEqual(SEED)
  })

  it('refuses a seed outside 16 to 64 bytes', () => {
    expect(() => derivePrivateKey(new Uint8Array(15), 'm')).toThrow()
    expect(() => derivePrivateKey(new Uint8Array(65), 'm')).toThrow()
    expect(() => derivePublicKey('seed' as unknown as Uint8Array, 'm')).toThrow()
  })
})

describe('no node outlives the call', () => {
  /** Every node the walk creates, whichever way it makes them. */
  function recordNodes (): HDKey[] {
    const nodes: HDKey[] = []
    const master = HDKey.fromMasterSeed.bind(HDKey)
    vi.spyOn(HDKey, 'fromMasterSeed').mockImplementation((...args) => { const node = master(...args); nodes.push(node); return node })
    const child = HDKey.prototype.deriveChild
    vi.spyOn(HDKey.prototype, 'deriveChild').mockImplementation(function (this: HDKey, index: number) { const node = child.call(this, index); nodes.push(node); return node })
    return nodes
  }

  it('leaves no private key in the master, the account or any step on the way to a private key', () => {
    const nodes = recordNodes()
    const key = derivePrivateKey(SEED, 'm/44\'/60\'/0\'/0/0')
    expect(nodes).toHaveLength(6)
    for (const node of nodes) expect(node.privateKey).toBeNull()
    expect(key).not.toEqual(new Uint8Array(32))
  })

  it('leaves no private key on the way to a public key', () => {
    const nodes = recordNodes()
    derivePublicKey(SEED, 'm/84\'/0\'/0\'/1/7')
    expect(nodes).toHaveLength(6)
    for (const node of nodes) expect(node.privateKey).toBeNull()
  })

  it('leaves no private key when a step throws', () => {
    const nodes = recordNodes()
    vi.spyOn(HDKey.prototype, 'deriveChild').mockImplementationOnce(function (this: HDKey, index: number) { nodes.push(this); throw new Error(`no child ${String(index)}`) })
    expect(() => derivePrivateKey(SEED, 'm/1/2/3')).toThrow('no child')
    for (const node of nodes) expect(node.privateKey).toBeNull()
  })
})
