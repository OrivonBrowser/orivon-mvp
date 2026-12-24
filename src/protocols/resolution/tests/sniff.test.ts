import { describe, expect, it } from 'vitest'
import { SNIFF_BYTES, looksLikeHtml, sniffRootType } from '../sniff.js'

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text)

describe('looksLikeHtml', () => {
  it('accepts a document that opens with a known tag, any case, after whitespace or a BOM', () => {
    for (const text of ['<!doctype html><title>x</title>', '  \n\t<HTML>', '<html lang="en">', '<head>', '<body>', '<script>1</script>', '<h1>hi</h1>', '<!-- c -->', '﻿<!DOCTYPE HTML>']) {
      expect(looksLikeHtml(bytes(text)), text).toBe(true)
    }
  })

  it('refuses everything else, including a tag name that only starts like one', () => {
    for (const text of ['%PDF-1.7', '', '   ', 'hello', '<htmlx>', '<abbr>', '<?xml version="1.0"?>', '{"a":1}', '<html', '<!doctype svg>']) {
      expect(looksLikeHtml(bytes(text)), text).toBe(false)
    }
    expect(looksLikeHtml(new Uint8Array([0x89, 0x50, 0x4e, 0x47]))).toBe(false)
  })
})

/** One byte per character, as the signatures are written. */
const latin1 = (text: string): Uint8Array => Uint8Array.from(text, (c) => c.charCodeAt(0))
/** An `ftyp` box of the given brands, the major one first. */
const ftyp = (major: string, ...compatible: string[]): string => `\x00\x00\x00${String.fromCharCode(16 + 4 * compatible.length)}ftyp${major}\x00\x00\x02\x00${compatible.join('')}`
const WEBM = '\x1a\x45\xdf\xa3\x9f\x42\x86\x81\x01\x42\x82\x84webm\x42\x87\x81\x02'

const SHOWN: ReadonlyArray<readonly [type: string, head: string]> = [
  ['image/x-icon', '\x00\x00\x01\x00'],
  ['image/x-icon', '\x00\x00\x02\x00'],
  ['image/bmp', 'BM'],
  ['image/gif', 'GIF87a'],
  ['image/gif', 'GIF89a'],
  ['image/webp', 'RIFF\x10\x00\x00\x00WEBPVP'],
  ['image/png', '\x89PNG\r\n\x1a\n'],
  ['image/jpeg', '\xff\xd8\xff'],
  ['audio/mpeg', 'ID3'],
  ['application/ogg', 'OggS\x00'],
  ['audio/wav', 'RIFF\x10\x00\x00\x00WAVE'],
  ['application/pdf', '%PDF-'],
  ['video/mp4', ftyp('mp42')],
  ['video/mp4', ftyp('isom', 'iso2', 'mp41')],
  ['video/webm', WEBM]
]

describe('sniffRootType', () => {
  it.each(SHOWN)('types %s from its signature', (type, head) => {
    expect(sniffRootType(latin1(`${head}\x00\x00rest`))).toBe(type)
  })

  it.each(SHOWN)('does not type %s from a signature cut short', (type, head) => {
    // The WebM DocType is followed by other elements here, so the cut is made inside `webm` itself.
    const cut = head === WEBM ? head.indexOf('webm') + 3 : head.length - 1
    // What is left of a signature made of letters alone reads as plain text.
    expect(sniffRootType(latin1(head.slice(0, cut)))).not.toBe(type)
  })

  it('keeps HTML typed as HTML, whatever it goes on to contain', () => {
    expect(sniffRootType(latin1('<html>GIF89a'))).toBe('text/html; charset=utf-8')
    expect(sniffRootType(latin1('<!--GIF89a--> %PDF-'))).toBe('text/html; charset=utf-8')
  })

  it('serves a file that is both picture-like and HTML-like as the picture, which runs nothing', () => {
    expect(sniffRootType(latin1('GIF89a<script>alert(1)</script>'))).toBe('image/gif')
    expect(sniffRootType(latin1('\x89PNG\r\n\x1a\n<!doctype html>'))).toBe('image/png')
    expect(sniffRootType(latin1(`${ftyp('mp42')}<html>`))).toBe('video/mp4')
  })

  it('types what holds nothing binary as plain text, SVG, XML, script and JSON included, so none of it runs or is saved', () => {
    for (const text of ['', 'Hello from IPFS Gateway Checker\n', 'tab\there, feed\x0c, line\r\n, colour \x1b[31m', 'caf\xc3\xa9', '<svg xmlns="http://www.w3.org/2000/svg">', '<?xml version="1.0"?><svg>', 'alert(1)', '{"a":1}', ' GIF89a']) {
      expect(sniffRootType(latin1(text)), text).toBe('text/plain; charset=utf-8')
    }
  })

  it('types UTF-16 text as plain text by its byte order mark, though half its bytes are zero', () => {
    expect(sniffRootType(latin1('\xff\xfeh\x00i\x00'))).toBe('text/plain; charset=utf-8')
    expect(sniffRootType(latin1('\xfe\xff\x00h\x00i'))).toBe('text/plain; charset=utf-8')
    expect(sniffRootType(latin1('h\x00i\x00'))).toBeUndefined()
  })

  it('guesses nothing for bytes no text holds', () => {
    for (const bytes of ['\x00\x00\x00\x00', 'words\x00', 'PK\x03\x04', '\x7fELF\x02\x01\x01', '\x1f\x8b\x08', '\x00asm']) {
      expect(sniffRootType(latin1(bytes)), bytes).toBeUndefined()
    }
  })

  it('refuses an ftyp box with no mp4 brand, of an odd size, or longer than the bytes read', () => {
    expect(sniffRootType(latin1(ftyp('avif', 'mif1')))).toBeUndefined()
    expect(sniffRootType(latin1(`\x00\x00\x00\x0eftypmp42`))).toBeUndefined()
    expect(sniffRootType(latin1(`\x00\x00\x04\x00ftypmp42`.padEnd(SNIFF_BYTES, '\x00')))).toBeUndefined()
  })

  it('refuses an EBML file whose DocType is not webm', () => {
    expect(sniffRootType(latin1(WEBM.replace('\x84webm', '\x88matroska')))).toBeUndefined()
  })
})
