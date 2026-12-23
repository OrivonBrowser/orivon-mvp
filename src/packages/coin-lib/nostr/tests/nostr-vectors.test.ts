import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { schnorr } from '@noble/curves/secp256k1'
import { hexToBytes } from '@noble/hashes/utils.js'
import { computeEventId } from '../nip01.js'
import { derivePrivateKey } from '../../keys/hd.js'
import { seedFromPhrase } from '../../keys/mnemonic.js'
import { signSchnorr, xOnlyPublicKey } from '../../keys/secp256k1.js'
import table from '../../../../standards/coins/nostr-0-1.vectors.json'
import { bytesOfHex, hexOf, npubOf, publicKeyOfNpub } from '../npub.js'

describe('the published NIP-06 rows', () => {
  it('give the keys and the npub from the phrase', () => {
    expect(table.nip06).toHaveLength(2)
    for (const row of table.nip06) {
      const seed = seedFromPhrase(row.phrase)
      expect(seed, row.source).not.toBeNull()
      const secret = derivePrivateKey(seed?.seed ?? new Uint8Array(), row.path)
      expect(hexOf(secret ?? new Uint8Array()), row.source).toBe(row.privateKey)
      expect(hexOf(xOnlyPublicKey(secret ?? new Uint8Array())), row.source).toBe(row.xOnlyPublicKey)
      expect(npubOf(xOnlyPublicKey(secret ?? new Uint8Array())), row.source).toBe(row.npub)
    }
  })
})

describe('the published NIP-19 rows', () => {
  it('encode a key as an npub and read it back', () => {
    for (const row of table.nip19) {
      expect(npubOf(hexToBytes(row.hex)), row.source).toBe(row.npub)
      expect(hexOf(publicKeyOfNpub(row.npub) ?? new Uint8Array()), row.source).toBe(row.hex)
    }
  })

  it('read one spelling of an npub only', () => {
    const [row] = table.nip19
    expect(publicKeyOfNpub(row?.npub.toUpperCase())).toBeNull()
    expect(publicKeyOfNpub(`${row?.npub.slice(0, -1) ?? ''}q`)).toBeNull()
    expect(publicKeyOfNpub(row?.npub.replace('npub', 'nsec'))).toBeNull()
    expect(publicKeyOfNpub(undefined)).toBeNull()
    expect(publicKeyOfNpub('npub1')).toBeNull()
    expect(npubOf(new Uint8Array(31))).toBeNull()
  })

  it('read hexadecimal of the length asked for', () => {
    expect(bytesOfHex('AB'.repeat(32), 32)?.length).toBe(32)
    expect(bytesOfHex('ab'.repeat(31), 32)).toBeNull()
    expect(bytesOfHex('zz'.repeat(32), 32)).toBeNull()
    expect(bytesOfHex(5, 1)).toBeNull()
  })
})

describe('the signed event rows', () => {
  it('have the id of their serialization, and the signature of their id, from the wallet code', async () => {
    expect(table.events.length).toBeGreaterThanOrEqual(7)
    for (const row of table.events) {
      const event = { created_at: row.created_at, kind: row.kind, tags: row.tags, content: row.content, pubkey: row.pubkey }
      expect(await computeEventId(event), row.serialized).toBe(row.id)
      const secret = hexToBytes(row.secretKey)
      expect(hexOf(xOnlyPublicKey(secret)), row.id).toBe(row.pubkey)
      expect(hexOf(signSchnorr(hexToBytes(row.id), secret, hexToBytes(row.auxRand))), row.id).toBe(row.sig)
      expect(schnorr.verify(hexToBytes(row.sig), hexToBytes(row.id), hexToBytes(row.pubkey)), row.id).toBe(true)
    }
  })

  it('cover the escapes NIP-01 writes, a non-ASCII text, tags of several lengths and a delegation', () => {
    const contents = table.events.map((row) => row.content)
    expect(contents.some((text) => text.includes('\n') && text.includes('"'))).toBe(true)
    expect(contents.some((text) => text.includes('\t') && text.includes('\\') && /[^\x00-\x7f]/.test(text))).toBe(true)
    expect(new Set(table.events.map((row) => row.tags.length)).size).toBeGreaterThanOrEqual(3)
    expect(table.events.some((row) => row.tags.some((tag) => tag[0] === 'delegation'))).toBe(true)
    expect(new Set(table.events.map((row) => row.kind))).toEqual(new Set([0, 1, 3, 7, 22_242]))
  })
})

describe('the published NIP-44 file', () => {
  it('is the file the standard prints a checksum of, byte for byte', () => {
    const bytes = readFileSync(new URL('../nip44.vectors.json', import.meta.url))
    expect(createHash('sha256').update(bytes).digest('hex')).toBe('269ed0f69e4c192512cc779e78c555090cebc7c785b609e338a62afc3ce25040')
  })
})
