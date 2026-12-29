import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { joinNames, namesIn, namesInFile } from '../hash-names.js'
import { base58, cidV0, cidV1 } from './hash-encodings.js'

const digest = createHash('sha256').update('the module').digest()
const HEX = digest.toString('hex')
const OTHER = createHash('sha256').update('another module').digest('hex')

const cidV1Raw = (): string => cidV1(digest)
const cidV1DagPb = (): string => cidV1(digest, 0x70)
const cidV0Of = (): string => cidV0(digest)
const cidV1Base58 = (bytes: Uint8Array): string => `z${base58(Uint8Array.from([1, 0x55, 0x12, 0x20, ...bytes]))}`
const OTHER_DIGEST = createHash('sha256').update('another module').digest()
/** The name of a node as it is written: a libp2p key in base36 (a CIDv1 of codec 0x72), and a peer identifier in base58 (a multihash of the identity function). */
const IPNS_NAME = `k${BigInt(`0x${Buffer.from([1, 0x72, 0x00, 0x24, 0x08, 0x01, 0x12, 0x20, ...OTHER_DIGEST]).toString('hex')}`).toString(36)}`
const PEER_ID = `1${base58(Uint8Array.from([0x24, 0x08, 0x01, 0x12, 0x20, ...OTHER_DIGEST]))}`
const names = (value: unknown): ReturnType<typeof namesIn> => namesIn(JSON.stringify(value))

/** A digest whose base64 has a slash in it, and one whose base58 is 43 characters: the forms the reader once took for something else. */
function digestWhere (test: (digest: Buffer) => boolean): Buffer {
  for (let n = 0; ; n += 1) {
    const found = createHash('sha256').update(`search ${String(n)}`).digest()
    if (test(found)) return found
  }
}

describe('the hashes a text writes', () => {
  it.each([
    ['hexadecimal', HEX],
    ['hexadecimal in capitals', HEX.toUpperCase()],
    ['after sha256:', `sha256:${HEX}`],
    ['as a multihash', `1220${HEX}`],
    ['after a word and an underscore', `copy_${HEX}`],
    ['as base64', digest.toString('base64')],
    ['as base64 without its padding', digest.toString('base64').replace(/=+$/, '')],
    ['as base64url', digest.toString('base64url')],
    ['as an integrity value', `sha256-${digest.toString('base64')}`],
    ['as a CIDv1 of raw bytes', cidV1Raw()],
    ['as a CIDv1 of a DAG node', cidV1DagPb()],
    ['as a CIDv0', cidV0Of()],
    ['as a CIDv1 in base58', cidV1Base58(digest)],
    ['as a multibase hexadecimal CID', `f01551220${HEX}`],
    ['as pairs joined by colons', HEX.match(/../g)?.join(':') ?? ''],
    ['as pairs joined by hyphens', HEX.match(/../g)?.join('-') ?? ''],
    ['in an address', `ipfs://${cidV1Raw()}/module.wasm`],
    ['in a path', `/ipfs/${cidV0Of()}`]
  ])('names it %s', (_form, written) => {
    const names = namesIn(JSON.stringify({ value: written }))
    expect(names.hashes.has(HEX)).toBe(true)
    expect(names.blind).toBe(false)
  })

  it('reads a string whose characters are written as JSON escapes, and a key', () => {
    const escaped = [...HEX].map((char) => `\\u00${char.charCodeAt(0).toString(16)}`).join('')
    expect(namesIn(`{"value":"${escaped}"}`).hashes.has(HEX)).toBe(true)
    expect(namesIn(`{"${HEX}":1}`).hashes.has(HEX)).toBe(true)
    expect(namesIn(`not json "${escaped}"`).hashes.has(HEX)).toBe(true)
  })

  it('reads a text that is not JSON, as it is written', () => {
    expect(namesIn(`{ not json ${HEX} and more`).hashes.has(HEX)).toBe(true)
  })

  it('does not take a longer run of hexadecimal digits, or a short word, for a hash', () => {
    expect(namesIn(JSON.stringify({ digest: `${HEX}${OTHER}` })).hashes.has(HEX)).toBe(false)
    expect(namesIn(JSON.stringify({ id: 'lib.sqlite3', version: '3.46.0', note: 'a few words' })).hashes.size).toBe(0)
  })

  it('is blind to a value long enough to encode a hash in a form it does not read, however many hashes it reads beside it', () => {
    const unread = 'z'.repeat(52)
    expect(namesIn(JSON.stringify({ digest: unread })).blind).toBe(true)
    const mixed = namesIn(JSON.stringify({ cid: cidV1Raw(), bundle: OTHER, digest: unread }))
    expect(mixed.blind).toBe(true)
    expect(mixed.hashes.has(HEX)).toBe(true)
    expect(mixed.hashes.has(OTHER)).toBe(true)
  })

  it('is not blind to short values, to hashes it reads, to the name of a node, or to words and numbers of the size a record holds', () => {
    expect(names({ id: 5, note: 'c2hvcnQ=', list: [1, null, true] }).blind).toBe(false)
    expect(names({ a: HEX, b: cidV0Of(), c: digest.toString('base64url'), d: 'assets/libs/short/module.wasm' }).blind).toBe(false)
    expect(names({ installedAt: 1_793_900_000_000, order: 3, ports: [80, 443, 8080], note: 'a few words, none of them long' }).blind).toBe(false)
    expect(names({ key: `ipns://${IPNS_NAME}`, peer: PEER_ID }).blind).toBe(false)
    expect(names({ key: IPNS_NAME }).hashes.size).toBe(0)
  })

  describe('a hash written as numbers', () => {
    it.each([
      ['a list of bytes', { digest: [...digest] }],
      ['a Buffer as JSON writes it', { digest: JSON.parse(JSON.stringify(digest)) as unknown }],
      ['a typed array as JSON writes it', { digest: JSON.parse(JSON.stringify(new Uint8Array(digest))) as unknown }],
      ['a list of 32-bit words', { digest: [...new Uint32Array(digest.buffer.slice(digest.byteOffset, digest.byteOffset + 32))] }],
      ['four words of 64 bits', { digest: [18446744073709551615, 18446744073709551615, 1, 2] }],
      ['a number that holds the digest', JSON.parse(`{"digest":${BigInt(`0x${HEX}`).toString()}}`) as unknown]
    ])('is a value it cannot read: %s', (_form, value) => {
      expect(names(value).blind).toBe(true)
    })

    it('is not taken from a short list of numbers, or from numbers inside a hash it reads', () => {
      expect(names({ ports: [80, 443] }).blind).toBe(false)
      expect(names({ digest: HEX, size: 1234 }).blind).toBe(false)
    })

    it('is a value it cannot read in a text that is not JSON as well', () => {
      expect(namesIn(`{ not json [${[...digest].join(', ')}]`).blind).toBe(true)
    })
  })

  describe('a hash written beside another value', () => {
    const unread = 'q'.repeat(50)

    it('is read whole, and a run with a hash in two forms names both', () => {
      const both = names({ src: `/ipfs/${cidV1Raw()}/${cidV1Base58(OTHER_DIGEST)}` })
      expect(both.hashes.has(HEX)).toBe(true)
      expect(both.hashes.has(OTHER_DIGEST.toString('hex'))).toBe(true)
      expect(both.blind).toBe(false)
      const joined = names({ k: `${HEX}-${cidV1Base58(OTHER_DIGEST)}` })
      expect(joined.hashes.has(OTHER_DIGEST.toString('hex'))).toBe(true)
      expect(joined.blind).toBe(false)
    })

    it('is blind to what remains of the run that it does not read', () => {
      expect(names({ src: `/ipfs/${cidV1Raw()}/${unread}` }).blind).toBe(true)
      expect(names({ k: `${HEX}-${unread}` }).blind).toBe(true)
      expect(names({ k: `${unread}-${HEX}` }).blind).toBe(true)
    })

    it('reads a hash written in base64 with a slash in it after a path, and a bare base58 digest of 43 characters', () => {
      const slashed = digestWhere((each) => each.toString('base64').includes('/'))
      const path = names({ url: `libs/${slashed.toString('base64')}` })
      expect(path.hashes.has(slashed.toString('hex'))).toBe(true)
      expect(path.blind).toBe(false)
      const short = digestWhere((each) => base58(each).length === 43)
      const bare = names({ k: base58(short) })
      expect(bare.hashes.has(short.toString('hex'))).toBe(true)
      expect(bare.blind).toBe(false)
    })
  })

  it('reads a string of megabytes without failing, is blind to it, and still finds a hash written inside it', () => {
    const huge = `${'x'.repeat(3_000_000)}${HEX}${'y'.repeat(3_000_000)}`
    const names = namesIn(JSON.stringify({ blob: huge }))
    expect(names.blind).toBe(true)
    expect(names.hashes.has(HEX)).toBe(true)
    expect(namesIn(`not json ${'x'.repeat(6_000_000)}`).blind).toBe(true)
  })

  it('joins what several texts name', () => {
    const joined = joinNames(namesIn(HEX), { hashes: new Set([OTHER]), blind: true })
    expect([...joined.hashes].sort()).toEqual([HEX, OTHER].sort())
    expect(joined.blind).toBe(true)
  })
})

describe('the hashes a file writes', () => {
  let folder = ''
  beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'orivon-hash-names-')) })
  afterEach(() => { rmSync(folder, { recursive: true, force: true }) })

  it('names none for a file that is not there, and cannot be told for one that cannot be read', () => {
    expect(namesInFile(join(folder, 'nowhere'))?.hashes.size).toBe(0)
    expect(namesInFile(folder)).toBeUndefined()
  })

  it('reads UTF-8, UTF-16 with its mark, and cannot be told for text it cannot decode', () => {
    const text = `{"hash":"${HEX}"}`
    writeFileSync(join(folder, 'utf8.json'), text)
    writeFileSync(join(folder, 'utf16.json'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')]))
    writeFileSync(join(folder, 'utf16be.json'), Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(text, 'utf16le').swap16()]))
    writeFileSync(join(folder, 'nomark.json'), Buffer.from(text, 'utf16le'))
    expect(namesInFile(join(folder, 'utf8.json'))?.hashes.has(HEX)).toBe(true)
    expect(namesInFile(join(folder, 'utf16.json'))?.hashes.has(HEX)).toBe(true)
    expect(namesInFile(join(folder, 'utf16be.json'))?.hashes.has(HEX)).toBe(true)
    expect(namesInFile(join(folder, 'nomark.json'))).toBeUndefined()
  })

  it('cannot be told for a file past the size read', () => {
    writeFileSync(join(folder, 'big.json'), ` ${'x'.repeat(9 * 1024 * 1024)}`)
    expect(namesInFile(join(folder, 'big.json'))).toBeUndefined()
  })
})
