// What the record codec reads over a fixed corpus, pinned: more than ten thousand values (the ones the codec's units hold, each cut, recased,
// spaced, given a trailing slash and another scheme) go through every function that reads a record, and a SHA-256 of each function's outputs is
// held here. The codec is a security boundary driven by data (record-types/): an edit to a type's file or to the codec that changes how any value
// reads, a refusal included, changes a digest and fails here, so the change is a decision and never a side effect. A digest that has to move is
// moved with the reason in the commit; the counts beside it say the corpus reads something of every function, so a digest of refusals alone proves nothing.

import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { varint } from 'multiformats'
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import { identity } from 'multiformats/hashes/identity'
import { sha256 } from 'multiformats/hashes/sha2'
import * as Digest from 'multiformats/hashes/digest'
import { TEXT_RECORD_TYPES } from '../../protocols/resolution/record-keys.js'
import { contentOf, dnslinkTypeOf, keyOf, readContenthash, readDefault, readText, writtenOf } from '../record-reading.js'
import type { RecordPointer } from '../record-reading.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const block = await sha256.digest(text('site'))
const ed25519 = identity.digest(new Uint8Array([0x08, 0x01, 0x12, 0x20, ...new Uint8Array(32).fill(7)]))
const v1 = CID.createV1(0x70, block)
const v0 = CID.createV0(block)
const key = CID.createV1(0x72, ed25519)
const swarmReference = (hex: string): string => CID.createV1(0xfa, Digest.create(0x1b, Buffer.from(hex, 'hex'))).toString()
const referenceHex = 'ab'.repeat(32)
const arweaveId = 'ZnV0dXJlLW9mLXRoZS13ZWItMDEyMzQ1Njc4OWFiY2Q'
const file = `0x${'0a'.repeat(20)}`
const hexV1 = '0123456789abcdef0123456789abcdef01234567'
const hexV2 = 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210'

/** The values the codec's units hold, and the spellings around them. */
const SEEDS: readonly string[] = [
  v1.toString(), v0.toString(), v1.toString(base36), key.toString(), key.toString(base36), CID.createV1(0x72, block).toString(base36), CID.createV1(0x71, block).toString(), CID.createV1(0x55, block).toString(),
  base58btc.baseEncode(block.bytes), base58btc.baseEncode(ed25519.bytes), CID.createV1(0xfa, Digest.create(0x1b, new Uint8Array(32).fill(7))).toString(), swarmReference(referenceHex), CID.createV1(0x70, identity.digest(text('docs.example'))).toString(),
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

/** One function's outputs over its inputs: a digest of each `[input, output]` pair in order, and how many inputs it read something from. */
class Tally {
  private readonly hash = createHash('sha256')
  read = 0
  total = 0
  add (input: unknown, output: unknown): void {
    this.hash.update(`${JSON.stringify([input, output ?? null])}\n`)
    this.total += 1
    if (output !== undefined) this.read += 1
  }

  digest (): string {
    return this.hash.digest('hex')
  }
}

const PROTOCOLS = ['ipfs', 'ipns', 'bzz', 'arw', 'web3', 'eth', 'magnet', 'https', 'http', 'ddoc', 'nothing']
const TYPED = ['ipfs', 'bzz', 'arw', 'magnet', 'ethfs', 'web3', 'https', 'http', 'gopher']
const KEYED = ['ipfs', 'bzz', 'arw', 'magnet']

/** What each function read over the corpus, as a digest; moving one is a change to how records read. */
const DIGESTS = {
  text: '806031fff55586f13f8f827e543f3722392ccaa9648b082a3619d8b7efc9fa3e',
  contenthash: 'e5aa3e7de3de9064f71359b2ef3839ef78a1c37de9e418d1f9cb42c3e56be1c9',
  dnslink: '0099a9048cc1be5ee3b58e7b269f1518cd21cb027e8aba5dd3ea0205795ee24b',
  default: 'f61984261ef0aef6dedbff049b2374f724de085e0878693a3d9c53cbe8506481',
  typed: '24d27f17bd59ff85dd8f0e5ecaacf688479a8452edf6de6a7db3ee46308d5ea3',
  key: '686696fc8cfeded2c0d27cf820c9d19fbd241a49d42806c4ac18f7d441ffe6aa',
  written: '2977e727b9a407d52ef10cea01af82f9655bb8fc971f503d274abdd9d8e734b4'
}

describe('the codec over its corpus', () => {
  it('reads every value as it did when this digest was taken', { timeout: 120_000 }, () => {
    const texts = new Tally()
    const pointers = new Map<string, RecordPointer>()
    for (const type of TEXT_RECORD_TYPES) {
      for (const value of VALUES) {
        const pointer = readText(type, value)
        texts.add([type, value], pointer)
        if (pointer !== undefined) pointers.set(JSON.stringify(pointer), pointer)
      }
    }
    const contenthashes = new Tally()
    for (const bytes of BYTES) contenthashes.add(Buffer.from(bytes).toString('hex'), readContenthash(bytes))
    const dnslinks = new Tally()
    for (const value of VALUES) dnslinks.add(value, dnslinkTypeOf(value))
    const defaults = new Tally()
    for (const protocol of PROTOCOLS) for (const value of VALUES) defaults.add([protocol, value], readDefault(protocol, value))
    const typed = new Tally()
    for (const type of TYPED) for (const value of WORDS) typed.add([type, value], contentOf(type, value))
    const keys = new Tally()
    // An address is a host name: it holds no space and no slash.
    for (const type of KEYED) for (const value of WORDS.filter((candidate) => !/[\s/]/.test(candidate))) keys.add([type, value], keyOf(type, value))
    const written = new Tally()
    for (const pointer of pointers.values()) written.add(pointer, writtenOf(pointer))

    // The corpus reads something through every function, so a digest of refusals alone would prove nothing.
    expect(texts.total).toBeGreaterThan(10_000)
    expect(contenthashes.total).toBeGreaterThan(300)
    for (const [name, tally, least] of [['text', texts, 3000], ['contenthash', contenthashes, 400], ['dnslink', dnslinks, 1500], ['default', defaults, 150], ['typed', typed, 150], ['key', keys, 25], ['written', written, 1000]] as const) {
      expect(tally.read, name).toBeGreaterThan(least)
    }
    expect({
      text: texts.digest(),
      contenthash: contenthashes.digest(),
      dnslink: dnslinks.digest(),
      default: defaults.digest(),
      typed: typed.digest(),
      key: keys.digest(),
      written: written.digest()
    }).toEqual(DIGESTS)
  })
})
