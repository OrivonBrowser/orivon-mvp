// The codec reads every value the readers it stands for read, the same way: a corpus of the values their tests hold, each cut, widened, recased
// and given another scheme, read by both, compared pointer for pointer ("nothing repaired" is the one rule both keep). While those readers stay
// in src/protocols/ this is the proof that moving them onto the data changed no record.

import { describe, expect, it } from 'vitest'
import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import * as Digest from 'multiformats/hashes/digest'
import { decodeContenthash } from '../../protocols/resolution/contenthash.js'
import { dnslinkRecordType } from '../../protocols/resolution/pointer-text.js'
import { parseTextRecord } from '../../protocols/resolution/text-records.js'
import { TEXT_RECORD_TYPES } from '../../protocols/resolution/record-keys.js'
import { referenceCid } from '../../protocols/swarm/reference.js'
import { answerOfRecords } from '../../protocols/verifier-host/name-records.js'
import { recordsOfReply } from '../../protocols/verifier-host/integration-resolver.js'
import { fixedPointerOf, keyRecordOf } from '../../protocols/verifier-host/typed-address.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { NameRecord } from '../../protocols/resolution/records.js'
import { contentOf, dnslinkTypeOf, keyOf, readContenthash, readDefault, readText, writtenOf } from '../record-reading.js'
import { shaped } from './old-pointer-shape.test-helpers.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const block = await sha256.digest(text('site'))
const ed25519 = identity.digest(new Uint8Array([0x08, 0x01, 0x12, 0x20, ...new Uint8Array(32).fill(7)]))
const v1 = CID.createV1(0x70, block)
const v0 = CID.createV0(block)
const key = CID.createV1(0x72, ed25519)
const referenceHex = 'ab'.repeat(32)
const arweaveId = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
const file = `0x${'0a'.repeat(20)}`
const hexV1 = '0123456789abcdef0123456789abcdef01234567'
const hexV2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'

/** The values the old tests hold, and the spellings around them. */
const SEEDS: readonly string[] = [
  v1.toString(), v0.toString(), v1.toString(base36), key.toString(), key.toString(base36), CID.createV1(0x72, block).toString(base36), CID.createV1(0x71, block).toString(), CID.createV1(0x55, block).toString(),
  base58btc.baseEncode(block.bytes), base58btc.baseEncode(ed25519.bytes), CID.createV1(0xfa, Digest.create(0x1b, new Uint8Array(32).fill(7))).toString(), referenceCid(referenceHex), CID.createV1(0x70, identity.digest(text('docs.example'))).toString(),
  referenceHex, referenceHex.toUpperCase(), referenceHex + referenceHex, referenceHex.slice(1), arweaveId, `${arweaveId}x`, '_-'.repeat(21) + 'a',
  hexV1, hexV1.toUpperCase(), hexV2, `1220${hexV2}`, `btih:${hexV1}`, `btmh:1220${hexV2}`, `btmh:${hexV2}`, `urn:btih:${hexV1}`, `urn:btmh:1220${hexV2}`, `URN:BTIH:${hexV1.toUpperCase()}`, 'MZXW6YTBOIMZXW6YTBOIMZXW6YTBOIMZ',
  file, file.toUpperCase().replace('0X', '0x'), `0x${hexV1}`, hexV1.slice(2),
  `web3://${file}`, `web3://${file}:333`, `web3://${file}:10`, `eth:${file}`, `es-m:${file}`, `1:${file}`, `01:${file}`, `oeth:${file}`,
  'docs.example', 'App.Example.org', 'localhost', 'a..b', '-a.com', 'a b.com', 'example.org/a',
  'https://example.com', 'https://example.com/app/', 'https://u:p@example.com', 'https://example.com/?a=1', 'http://127.0.0.1:8080/x', 'javascript:alert(1)',
  `sha256:${'cd'.repeat(32)}`, `sha256:${'CD'.repeat(32)}`, `sha512:${'cd'.repeat(32)}`,
  `magnet:?xt=urn:btih:${hexV1}&dn=x`, `magnet:?xt=urn:btmh:1220${hexV2}`, `magnet:?xt=urn:btmh:1220${hexV2}&xt=urn:btih:${hexV1}`, `magnet:?xt=urn:btih:${hexV1}&xt=urn:btih:${'a'.repeat(40)}`, `magnet:?dn=a%20b&xt=urn%3Abtih%3A${hexV1}`, 'magnet:?xt=urn:btih:%zz'
]

/** Twelve more content ids and keys, each in the forms they are written in. */
const GENERATED: readonly string[] = (await Promise.all(Array.from({ length: 12 }, async (_, index) => await sha256.digest(text(`seed ${index}`))))).flatMap((digest, index) => [
  CID.createV1(0x72, digest).toString(base36), CID.createV1(0x72, digest).toString(), base58btc.baseEncode(digest.bytes), CID.createV1(0x70, digest).toString(), CID.createV1(0x70, digest).toString(base36), CID.createV0(digest).toString(),
  CID.createV1(0x72, digest).toString(base36).toUpperCase(), CID.createV1(0xfa, Digest.create(0x1b, digest.digest)).toString(), Buffer.from(digest.digest).toString('hex'), Buffer.from(digest.digest).toString('base64url'),
  `k${String(index)}${Buffer.from(digest.digest).toString('hex').slice(0, 40)}`
])

const SCHEMES = ['', 'ipfs://', '/ipfs/', 'ipns://', '/ipns/', 'bzz://', 'ar://', 'eth://', 'web3://', 'magnet:?xt=urn:btih:', 'magnet:?xt=urn:btmh:1220', 'https://', 'http://', '/arw/', '/magnet/', 'sha256:']
const NAMES = [...SEEDS, ...GENERATED]

/** A value cut, widened, recased and spaced: what a record might be when it is not exactly right. */
const around = (value: string): string[] => [value, value.toUpperCase(), ` ${value}`, `${value}/`, value.slice(1), value.slice(0, -1), `${value}0`]

/** Each seed bare, and under every scheme, then around. */
const VALUES: readonly string[] = [...new Set(NAMES.flatMap((name) => SCHEMES.flatMap((scheme) => around(`${scheme}${name}`))))]
/** What a typed address holds: a word, or a whole link. */
const WORDS: readonly string[] = [...new Set(NAMES.flatMap((name) => [...around(name), ...around(`magnet:?xt=urn:btih:${name}`)]))]

const varintOf = (code: number): Uint8Array => varint.encodeTo(code, new Uint8Array(varint.encodingLength(code)))
const coded = (code: number, body: Uint8Array): Uint8Array => new Uint8Array([...varintOf(code), ...body])

const CODES = [0xe3, 0xe4, 0xe5, 0xb29910, 0x01bc, 0x01bd, 0xb19910, 0xe7, 0x00, 0x45, 0x65, 0x69, 0x1234, 0x7f, 0x80]
const BODIES: readonly Uint8Array[] = [
  new Uint8Array(), new Uint8Array([1]), new Uint8Array([1, 2, 3]), new Uint8Array(31), new Uint8Array(32).fill(7), new Uint8Array(33),
  v1.bytes, v0.bytes, key.bytes, CID.createV1(0x70, ed25519).bytes, CID.createV1(0x72, block).bytes, new Uint8Array([...v1.bytes, 0]), v1.bytes.subarray(0, v1.bytes.length - 1),
  CID.createV1(0xfa, Digest.create(0x1b, new Uint8Array(32).fill(7))).bytes, CID.createV1(0x55, Digest.create(0x1b, new Uint8Array(32).fill(7))).bytes, CID.createV1(0xfa, Digest.create(0x12, new Uint8Array(32).fill(7))).bytes,
  CID.createV1(0xfa, Digest.create(0x1b, new Uint8Array(31).fill(7))).bytes, new Uint8Array([...CID.createV1(0xfa, Digest.create(0x1b, new Uint8Array(32).fill(7))).bytes, 0]),
  ...['docs.example', 'App.Uniswap.org', 'localhost', 'a..b', 'x'.repeat(64) + '.com', 'a b.com'].map((name) => CID.createV1(0x70, identity.digest(text(name))).bytes),
  CID.createV1(0x72, identity.digest(text('docs.example'))).bytes, CID.createV1(0x70, identity.digest(new Uint8Array([0xff, 0x2e, 0x63]))).bytes
]
const BYTES: readonly Uint8Array[] = [
  new Uint8Array(), new Uint8Array([0xe3]), new Uint8Array([0x80]), new Uint8Array([0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80, 0x80]),
  ...CODES.flatMap((code) => BODIES.map((body) => coded(code, body))),
  ...[`eth://${file}`, `eth://0x${'AB'.repeat(20)}`, `eth://${file}x`, `eth://${file}/`, `eth://${file}\n`, 'eth://', 'eth://vitalik.eth', `ETH://${file}`, `eth:/${file}`, `ipfs://${file}`, `eth://${file.slice(0, -2)}`].flatMap((value) => [text(value), new Uint8Array([...text(value), 0xff])])
]

const RECORD: Pick<NameRecord, 'provenance'> = { provenance: { via: 'fixture' } }

describe('the codec and the readers it stands for', () => {
  it('read every text record alike, for every type with a key, and for the two records that are no type\'s', { timeout: 60_000 }, () => {
    expect(TEXT_RECORD_TYPES.length).toBe(10)
    let compared = 0
    const read = new Map<string, number>()
    for (const type of TEXT_RECORD_TYPES) {
      for (const value of VALUES) {
        const old = parseTextRecord(type, value)
        expect(readText(type, value), `${type} ${JSON.stringify(value)}`).toEqual(old === undefined ? undefined : shaped(old))
        compared += 1
        if (old !== undefined) read.set(type, (read.get(type) ?? 0) + 1)
      }
    }
    expect(compared).toBeGreaterThan(10_000)
    // The corpus reads something of every type, so equal refusals alone prove nothing.
    for (const type of TEXT_RECORD_TYPES) expect(read.get(type) ?? 0, type).toBeGreaterThanOrEqual(3)
  })

  it('read every contenthash alike', () => {
    const kinds = new Set<string>()
    for (const bytes of BYTES) {
      const old = decodeContenthash(bytes)
      expect(readContenthash(bytes), Buffer.from(bytes).toString('hex')).toEqual(old === undefined ? undefined : shaped(old))
      if (old !== undefined) kinds.add(old.kind)
    }
    expect(BYTES.length).toBeGreaterThan(300)
    expect([...kinds].sort()).toEqual(['arweave', 'dnslink', 'ethfs', 'ipfs', 'ipns-key', 'swarm', 'unsupported'])
  })

  it('tell every DNSLink value\'s type alike', () => {
    const types = new Set<string | undefined>()
    for (const value of VALUES) {
      expect(dnslinkTypeOf(value), JSON.stringify(value)).toBe(dnslinkRecordType(value))
      types.add(dnslinkRecordType(value))
    }
    expect([...types].sort()).toEqual(['arw', 'ipfs', 'magnet', undefined])
  })

  it('read a resolver\'s default alike, for every protocol word and any value', { timeout: 60_000 }, async () => {
    const entry = { namespace: '.fixturens', handle: 'r1', name: 'Fixture names', reaches: false }
    const sample = VALUES.filter((_, index) => index % 4 === 0)
    const kinds = new Set<string>()
    for (const protocol of ['ipfs', 'ipns', 'bzz', 'arw', 'web3', 'eth', 'magnet', 'https', 'http', 'ddoc', 'nothing']) {
      for (const value of sample) {
        const records = await recordsOfReply({ ownerDefault: { type: protocol, value }, records: [] }, entry, true)
        const read = readDefault(protocol, value)
        const found = records[0]?.pointer
        expect(read, `${protocol} ${JSON.stringify(value)}`).toEqual(found === undefined ? undefined : shaped(found))
        if (found !== undefined) kinds.add(found.kind)
      }
    }
    expect([...kinds].sort()).toEqual(['arweave', 'dnslink', 'ethfs', 'ipfs', 'ipns-key', 'swarm', 'web3'].sort())
  })

  it('read a content id typed after a scheme alike, for each record type', { timeout: 60_000 }, () => {
    let read = 0
    for (const type of ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'gopher']) {
      for (const value of WORDS) {
        const old = fixedPointerOf(type, value)
        expect(contentOf(type, value), `${type} ${JSON.stringify(value)}`).toEqual(typeof old === 'string' ? undefined : shaped(old.pointer))
        if (typeof old !== 'string') read += 1
      }
    }
    expect(read).toBeGreaterThan(100)
  })

  it('read a key typed after a scheme alike, for any host name', () => {
    let read = 0
    for (const type of ['ipfs', 'bzz', 'arw', 'magnet']) {
      // An address is a host name: it holds no space and no slash.
      for (const value of WORDS.filter((candidate) => !/[\s/]/.test(candidate))) {
        const old = keyRecordOf({ identity: type } as unknown as SchemeClaim, value)
        expect(keyOf(type, value), `${type} ${JSON.stringify(value)}`).toEqual(old === undefined ? undefined : shaped(old.record.pointer))
        if (old !== undefined) read += 1
      }
    }
    expect(read).toBeGreaterThan(25)
  })

  it('write every pointer a resolver\'s answer writes alike', () => {
    const pointers = [...new Set(VALUES)].flatMap((value) => TEXT_RECORD_TYPES.map((type) => parseTextRecord(type, value))).filter((pointer) => pointer !== undefined)
    const seen = new Set<string>()
    for (const pointer of pointers) {
      const answer = answerOfRecords([{ type: 'contenthash', pointer, ...RECORD } as NameRecord])
      const written = answer.ownerDefault === null ? undefined : { protocol: answer.ownerDefault.type, value: answer.ownerDefault.value }
      seen.add(pointer.kind)
      expect(writtenOf(shaped(pointer)), JSON.stringify(pointer)).toEqual(written)
    }
    expect([...seen].sort()).toEqual(['arweave', 'dnslink', 'ddoc-root', 'ethfs', 'ipfs', 'ipns-key', 'link', 'magnet', 'swarm', 'unsupported', 'url', 'web3'].sort())
  })
})
