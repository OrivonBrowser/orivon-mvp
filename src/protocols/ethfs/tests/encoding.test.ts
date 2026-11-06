import { gzip } from 'pako'
import { describe, expect, it } from 'vitest'
import { decodeBase64, decodeStored, encodeBase64, encodeUpload, gunzipBounded, RAW_ENCODING, uploaderEncoding } from '../encoding.js'
import { EthfsRefused } from '../refused.js'
import { mainnetFile } from './vectors.test-helpers.js'

const ascii = (text: string): Uint8Array => new TextEncoder().encode(text)

function reason (fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (error) {
    return error instanceof EthfsRefused ? error.reason : `other: ${String(error)}`
  }
  return undefined
}

describe('base64', () => {
  it('agrees with Node for every length up to 40', () => {
    for (let length = 0; length <= 40; length++) {
      const bytes = new Uint8Array(length).map((_, i) => (i * 37 + length * 11) & 0xff)
      const text = Buffer.from(bytes).toString('base64')
      expect(new TextDecoder().decode(encodeBase64(bytes))).toBe(text)
      expect(decodeBase64(ascii(text))).toEqual(bytes)
    }
  })

  it('decodes the stored text of a real file to the bytes it was made of, and spells it the same way back', () => {
    const svg = mainnetFile('snake.svg')
    const stored = svg.sliceCodes.values().next().value as Uint8Array
    const text = stored.subarray(1)
    expect(encodeBase64(decodeBase64(text))).toEqual(text)
  })

  it('refuses text that is not standard padded base64 spelt one way', () => {
    expect(reason(() => decodeBase64(ascii('QUJD\n')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QUJ')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QU JD')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QU=D')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QUJ-')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QUJ_')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('====')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QR==')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QUK=')))).toBe('bad-encoding')
    expect(reason(() => decodeBase64(ascii('QUJDQQ==QUJD')))).toBe('bad-encoding')
  })
})

describe('gunzipBounded', () => {
  const original = ascii('console.log("hello hello hello hello")\n'.repeat(50))

  it('inflates one gzip member', () => {
    expect(gunzipBounded(gzip(original))).toEqual(original)
  })

  it('refuses output past the bound as it is produced, not after', () => {
    const bomb = gzip(new Uint8Array(20 * 1024 * 1024))
    expect(bomb.length).toBeLessThan(40 * 1024)
    expect(reason(() => gunzipBounded(bomb, 1024 * 1024))).toBe('bomb')
    expect(gunzipBounded(gzip(new Uint8Array(1024)), 1024).length).toBe(1024)
    expect(reason(() => gunzipBounded(gzip(new Uint8Array(1025)), 1024))).toBe('bomb')
  })

  it('refuses bytes after the member, a second member, and trailing zeros', () => {
    const member = gzip(original)
    expect(reason(() => gunzipBounded(new Uint8Array([...member, 1])))).toBe('trailing-data')
    expect(reason(() => gunzipBounded(new Uint8Array([...member, 0])))).toBe('trailing-data')
    expect(reason(() => gunzipBounded(new Uint8Array([...member, ...gzip(original)])))).toBe('trailing-data')
  })

  it('refuses a truncated stream, a failed checksum, another format and nothing', () => {
    const member = gzip(original)
    expect(reason(() => gunzipBounded(member.subarray(0, member.length - 3)))).toBe('bad-gzip')
    expect(reason(() => gunzipBounded(member.subarray(0, 12)))).toBe('bad-gzip')
    const crc = member.slice()
    crc[crc.length - 6] = (crc[crc.length - 6] as number) ^ 1
    expect(reason(() => gunzipBounded(crc))).toBe('bad-gzip')
    const size = member.slice()
    size[size.length - 1] = (size[size.length - 1] as number) ^ 1
    expect(reason(() => gunzipBounded(size))).toBe('bad-gzip')
    expect(reason(() => gunzipBounded(new Uint8Array([0x78, 0x9c, 3, 0, 0, 0, 0, 1])))).toBe('bad-gzip')
    expect(reason(() => gunzipBounded(new Uint8Array()))).toBe('bad-gzip')
    expect(reason(() => gunzipBounded(ascii('plain text')))).toBe('bad-gzip')
  })
})

describe('decodeStored', () => {
  it('undoes base64 and then gzip, and returns raw text as it is', () => {
    const original = ascii('<p>hello</p>')
    const raw = decodeStored(original, RAW_ENCODING)
    expect(raw).toBe(original)
    expect(decodeStored(encodeBase64(original), { base64: true, gzip: false })).toEqual(original)
    expect(decodeStored(gzip(original), { base64: false, gzip: true })).toEqual(original)
    expect(decodeStored(encodeBase64(gzip(original)), { base64: true, gzip: true })).toEqual(original)
  })

  it('bounds the output of the gunzip it is asked for', () => {
    const bomb = encodeBase64(gzip(new Uint8Array(100_000)))
    expect(reason(() => decodeStored(bomb, { base64: true, gzip: true }, 1000))).toBe('bomb')
  })

  it('reads the encoding of the web uploader from a filename', () => {
    expect(uploaderEncoding('p5.min.js.gz')).toEqual({ base64: true, gzip: true })
    expect(uploaderEncoding('index.html')).toEqual({ base64: true, gzip: false })
  })
})

describe('encodeUpload', () => {
  const original = ascii('<!doctype html><title>x</title>'.repeat(20))

  it('prepares a file as the web uploader does, and reads back through its own filename', () => {
    const plain = encodeUpload(original, 'index.html', { type: 'text/html' })
    expect(plain.filename).toBe('index.html')
    expect(new TextDecoder().decode(plain.metadata)).toBe('{"type":"text/html","encoding":"base64"}')
    expect(decodeStored(plain.content, uploaderEncoding(plain.filename))).toEqual(original)

    const zipped = encodeUpload(original, 'index.html', { type: 'text/html', gzip: true, license: 'cc0' })
    expect(zipped.filename).toBe('index.html.gz')
    expect(new TextDecoder().decode(zipped.metadata)).toBe('{"type":"text/html","encoding":"base64","compression":"gzip","license":"cc0"}')
    expect(decodeStored(zipped.content, uploaderEncoding(zipped.filename))).toEqual(original)
    expect(zipped.content.length).toBeLessThan(plain.content.length)
  })

  it('leaves out the type and licence it is not given', () => {
    expect(new TextDecoder().decode(encodeUpload(original, 'a.bin').metadata)).toBe('{"encoding":"base64"}')
  })
})
