import { describe, expect, it, vi } from 'vitest'
import { concat, fromHex, strictText, toHex, utf8 } from '../bytes.js'
import { CODES, STATUS, Web3Error } from '../errors.js'
import { LIMITS, MIB } from '../limits.js'
import { checkedContentType, EXTENSIONS, extensionOf, manualMime, sniffMime, typeOfExtension } from '../mime.js'
import { normalizeName } from '../names.js'
import { percentDecode } from '../percent.js'
import { abortable } from '../reader.js'

describe('bytes', () => {
  it('converts hex both ways and refuses what is not hex', () => {
    expect(toHex(fromHex('0x00ff10'))).toBe('00ff10')
    expect(fromHex('00ff')).toEqual(Uint8Array.of(0, 255))
    expect(() => fromHex('0xabc')).toThrow()
    expect(() => fromHex('0xzz')).toThrow()
  })

  it('joins and reads UTF-8 strictly', () => {
    expect(concat(Uint8Array.of(1), Uint8Array.of(2, 3))).toEqual(Uint8Array.of(1, 2, 3))
    expect(strictText(utf8('hé'))).toBe('hé')
    expect(strictText(Uint8Array.of(0xff))).toBeNull()
  })
})

describe('names of any namespace', () => {
  it('accepts a name of two labels or more with ASCII labels, in lower case, under any ending', () => {
    expect(normalizeName('Vitalik.ETH')).toBe('vitalik.eth')
    expect(normalizeName('a.b-c_d.eth')).toBe('a.b-c_d.eth')
    expect(normalizeName('vitalik.com')).toBe('vitalik.com')
    expect(normalizeName('x.some-ending')).toBe('x.some-ending')
  })

  it('refuses what cannot be a name', () => {
    expect(normalizeName('eth')).toBeNull()
    expect(normalizeName('.eth')).toBeNull()
    expect(normalizeName('a..eth')).toBeNull()
    expect(normalizeName('a b.eth')).toBeNull()
    expect(normalizeName('a.e_th')).toBeNull()
    expect(normalizeName('1.2.3.4')).toBeNull()
    expect(normalizeName(`${'a'.repeat(64)}.eth`)).toBeNull()
    expect(normalizeName(`${'a.'.repeat(130)}eth`)).toBeNull()
  })
})

describe('media types', () => {
  it('finds an extension in the last segment only', () => {
    expect(extensionOf('/view/9352.svg')).toBe('svg')
    expect(extensionOf('/a.b/c')).toBeNull()
    expect(extensionOf('/')).toBeNull()
    expect(extensionOf('')).toBeNull()
    expect(extensionOf('/a/b.tar.gz')).toBe('gz')
  })

  it('declares a page for no extension, the table\'s type for a known one and nothing for an unknown one (manual mode)', () => {
    expect(manualMime('/')).toBe('text/html')
    expect(manualMime('')).toBe('text/html')
    expect(manualMime('/index')).toBe('text/html')
    expect(manualMime('/x.svg')).toBe('image/svg+xml')
    expect(manualMime('/x.PNG')).toBe('image/png')
    expect(manualMime('/x.unknownext')).toBe('')
  })

  it('has a type for the common web formats and none for a name inherited from Object', () => {
    for (const ext of ['html', 'css', 'js', 'mjs', 'json', 'svg', 'png', 'jpg', 'webp', 'wasm', 'woff2', 'txt', 'mp4', 'pdf']) expect(EXTENSIONS[ext], ext).toBeTruthy()
    expect(typeOfExtension('JS')).toBe('text/javascript')
    expect(typeOfExtension('nope')).toBe('')
    expect(typeOfExtension('constructor')).toBe('')
    expect(manualMime('/x.toString')).toBe('')
  })

  it('checks a mime.content value (ERC-7087)', () => {
    expect(checkedContentType('text/html')).toBe('text/html')
    expect(checkedContentType('text/html,charset=utf-8')).toBe('text/html,charset=utf-8')
    expect(checkedContentType('texthtml')).toBe('')
    expect(checkedContentType('a/b/c')).toBe('')
    expect(checkedContentType('text/ht ml')).toBe('')
  })

  it('sniffs by signature, then markup, JSON and text', () => {
    const png = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0)
    expect(sniffMime(png)).toBe('image/png')
    expect(sniffMime(Uint8Array.of(0xff, 0xd8, 0xff, 0xe0))).toBe('image/jpeg')
    expect(sniffMime(utf8('GIF89a....'))).toBe('image/gif')
    expect(sniffMime(concat(utf8('RIFF'), new Uint8Array(4), utf8('WEBPVP8 ')))).toBe('image/webp')
    expect(sniffMime(utf8('%PDF-1.7'))).toBe('application/pdf')
    expect(sniffMime(utf8('<svg xmlns="http://www.w3.org/2000/svg"></svg>'))).toBe('image/svg+xml')
    expect(sniffMime(utf8('<?xml version="1.0"?><svg></svg>'))).toBe('image/svg+xml')
    expect(sniffMime(utf8('  <!DOCTYPE html><title>x</title>'))).toBe('text/html')
    expect(sniffMime(utf8('<html><body>x'))).toBe('text/html')
    expect(sniffMime(utf8('{"a":[1,2]}'))).toBe('application/json')
    expect(sniffMime(utf8('{not json'))).toBe('text/plain')
    expect(sniffMime(utf8('hello, world\n'))).toBe('text/plain')
    expect(sniffMime(Uint8Array.of(0, 1, 2, 3))).toBe('application/octet-stream')
    expect(sniffMime(Uint8Array.of(0xff, 0xfe, 0xfd))).toBe('application/octet-stream')
    expect(sniffMime(new Uint8Array(0))).toBe('text/plain')
  })
})

describe('percent-decoding', () => {
  it('decodes a segment as it stands and a form with plus as space', () => {
    expect(percentDecode('%21%2F%3F%25')).toBe('!/?%')
    expect(percentDecode('%F0%9F%99%82')).toBe('\u{1F642}')
    expect(percentDecode('a+b')).toBe('a+b')
    expect(percentDecode('a+b%2Bc', { form: true })).toBe('a b+c')
    expect(percentDecode('plain')).toBe('plain')
  })

  it.each(['%AG%A1', '%', '%4', '%FF', '%C3'])('refuses %s', (text) => {
    expect(() => percentDecode(text)).toThrow(Web3Error)
  })
})

describe('errors and limits', () => {
  it('has the closed list of codes, each with an HTTP-like status', () => {
    expect(CODES).toEqual(['invalid-url', 'unsupported-chain', 'name-not-found', 'no-contract', 'reverted', 'bad-answer', 'too-large', 'unsupported-encoding', 'chain-unavailable', 'ethstorage-off', 'ethstorage-unavailable', 'aborted'])
    for (const code of CODES) {
      const error = new Web3Error(code, { reason: 'x' })
      expect(error.status).toBe(STATUS[code])
      expect(error.status).toBeGreaterThanOrEqual(400)
      expect(error.message).toContain(code)
    }
  })

  it('keeps the limits, frozen, and every one of them bounded', () => {
    expect(LIMITS.chunks).toBe(512)
    expect(LIMITS.chunkedBytes).toBe(16 * MIB)
    expect(LIMITS.calldataBytes).toBe(128 * 1024)
    expect(LIMITS.returnBytes).toBe(MIB)
    expect(LIMITS.readBytes).toBe(MIB)
    expect(LIMITS.headers).toBe(32)
    expect(Object.isFrozen(LIMITS)).toBe(true)
    for (const [name, value] of Object.entries(LIMITS)) expect(Number.isSafeInteger(value) && value > 0, name).toBe(true)
  })
})

describe('work given up before it began', () => {
  it('ends as aborted, and still takes the failure of the work', async () => {
    const lost = vi.fn()
    process.on('unhandledRejection', lost)
    try {
      await expect(abortable(Promise.reject(new Error('down')), AbortSignal.abort())).rejects.toMatchObject({ code: 'aborted' })
      await new Promise<void>((resolve) => { setImmediate(resolve) })
      expect(lost).not.toHaveBeenCalled()
    } finally {
      process.off('unhandledRejection', lost)
    }
  })
})
