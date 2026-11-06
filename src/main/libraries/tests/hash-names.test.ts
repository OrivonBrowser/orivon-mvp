import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { joinNames, namesIn, namesInFile } from '../hash-names.js'
import { cidV0, cidV1 } from './hash-encodings.js'

const digest = createHash('sha256').update('the module').digest()
const HEX = digest.toString('hex')
const OTHER = createHash('sha256').update('another module').digest('hex')

const cidV1Raw = (): string => cidV1(digest)
const cidV1DagPb = (): string => cidV1(digest, 0x70)
const cidV0Of = (): string => cidV0(digest)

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

  it('is not blind to short values, to hashes it reads, or to a path of short segments', () => {
    expect(namesIn(JSON.stringify({ id: 5, note: 'c2hvcnQ=', list: [1, null, true] })).blind).toBe(false)
    expect(namesIn(JSON.stringify({ a: HEX, b: cidV0Of(), c: digest.toString('base64url'), d: 'assets/libs/some-folder/another-one/module' })).blind).toBe(false)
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
