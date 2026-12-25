// How much work an icon asks of whoever draws it. Its size in bytes says nothing: a few hundred bytes of PNG can
// declare a picture of gigabytes, and a few of SVG can draw billions of shapes. The browser's own window draws every
// tab's icon, so an icon is held to these bounds before it is one. Read from the header alone; a header that cannot be
// read is one the decoder cannot draw from either. Pure, no Electron.

import { Buffer } from 'node:buffer'
import type { SniffedImageType } from './favicon-format.js'

/** Far past any icon a site serves, and at 4 bytes a pixel still only 64 MiB decoded. */
export const MAX_ICON_SIDE = 4096
/** `<use>` draws its target again, so uses of uses multiply: this many in all can draw a few hundred thousand shapes at most. */
export const MAX_SVG_USES = 32

type Size = readonly [width: number, height: number]

const latin1 = (bytes: Uint8Array): string => Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('latin1')
const view = (bytes: Uint8Array): DataView => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

function pngSizes (bytes: Uint8Array): Size[] {
  const data = view(bytes)
  for (let at = 8; at + 16 <= bytes.length; at += 12 + data.getUint32(at)) {
    if (latin1(bytes.subarray(at + 4, at + 8)) === 'IHDR') return [[data.getUint32(at + 8), data.getUint32(at + 12)]]
  }
  return []
}

function jpegSizes (bytes: Uint8Array): Size[] {
  const data = view(bytes)
  const sizes: Size[] = []
  for (let at = 2; at + 9 <= bytes.length;) {
    if (bytes[at] !== 0xff) { at++; continue }
    const marker = bytes[at + 1]!
    if (marker === 0xff) { at++; continue }
    // Markers that stand alone, with no length after them.
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9) || marker === 0x00) { at += 2; continue }
    // Start-of-frame, but for the three codes in that range that are tables.
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) sizes.push([data.getUint16(at + 7), data.getUint16(at + 5)])
    at += 2 + data.getUint16(at + 2)
  }
  return sizes
}

/** The screen's size and each frame's own: a decoder may grow the screen to hold a frame. */
function gifSizes (bytes: Uint8Array): Size[] {
  if (bytes.length < 13) return []
  const data = view(bytes)
  const sizes: Size[] = [[data.getUint16(6, true), data.getUint16(8, true)]]
  const table = (flags: number): number => (flags & 0x80) === 0 ? 0 : 3 * (2 << (flags & 7))
  const skipBlocks = (from: number): number => {
    let at = from
    while (at < bytes.length && bytes[at] !== 0) at += 1 + bytes[at]!
    return at + 1
  }
  for (let at = 13 + table(bytes[10]!); at < bytes.length;) {
    if (bytes[at] === 0x21) at = skipBlocks(at + 2)
    else if (bytes[at] === 0x2c && at + 10 <= bytes.length) {
      sizes.push([data.getUint16(at + 5, true), data.getUint16(at + 7, true)])
      at = skipBlocks(at + 10 + table(bytes[at + 9]!) + 1)
    } else break
  }
  return sizes
}

/** A bitmap header as a `.bmp` holds it after its file header, and an `.ico` holds it bare. */
function dibSizes (bytes: Uint8Array): Size[] {
  if (bytes.length < 12) return []
  const data = view(bytes)
  const header = data.getUint32(0, true)
  if (header === 12) return [[data.getUint16(4, true), data.getUint16(6, true)]]
  // No bitmap header is shorter or longer than this.
  if (header < 16 || header > 124) return []
  return [[Math.abs(data.getInt32(4, true)), Math.abs(data.getInt32(8, true))]]
}

function icoSizes (bytes: Uint8Array): Size[] {
  if (bytes.length < 6) return []
  const data = view(bytes)
  const sizes: Size[] = []
  const count = Math.min(data.getUint16(4, true), Math.floor((bytes.length - 6) / 16))
  for (let i = 0; i < count; i++) {
    const image = bytes.subarray(data.getUint32(6 + i * 16 + 12, true))
    if (latin1(image.subarray(1, 4)) === 'PNG') sizes.push(...pngSizes(image))
    // An icon's bitmap declares its picture and its mask as one height.
    else sizes.push(...dibSizes(image).map(([width, height]): Size => [width, height / 2]))
  }
  return sizes
}

function webpSizes (bytes: Uint8Array): Size[] {
  if (bytes.length < 30) return []
  const data = view(bytes)
  const u24 = (at: number): number => data.getUint16(at, true) + bytes[at + 2]! * 0x10000
  const kind = latin1(bytes.subarray(12, 16))
  if (kind === 'VP8X') return [[u24(24) + 1, u24(27) + 1]]
  if (kind === 'VP8 ') return [[data.getUint16(26, true) & 0x3fff, data.getUint16(28, true) & 0x3fff]]
  const bits = data.getUint32(21, true)
  return kind === 'VP8L' ? [[(bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1]] : []
}

/** Every `ispe` property: the size of each picture an AVIF holds. */
function avifSizes (bytes: Uint8Array): Size[] {
  const data = view(bytes)
  const text = latin1(bytes)
  const sizes: Size[] = []
  for (let at = text.indexOf('ispe'); at !== -1 && at + 16 <= bytes.length; at = text.indexOf('ispe', at + 4)) {
    sizes.push([data.getUint32(at + 8), data.getUint32(at + 12)])
  }
  return sizes
}

const RASTER_SIZES: Record<Exclude<SniffedImageType, 'image/svg+xml'>, (bytes: Uint8Array) => Size[]> = {
  'image/png': pngSizes,
  'image/jpeg': jpegSizes,
  'image/gif': gifSizes,
  'image/x-icon': icoSizes,
  'image/bmp': (bytes) => dibSizes(bytes.subarray(14)),
  'image/webp': webpSizes,
  'image/avif': avifSizes
}

/**
 * True for an SVG that declares no entity (entities that expand one another grow without bound while being parsed, and a
 * real icon declares none), with few enough `<use>` elements, no `<marker>` (drawn at every point of a path, and markers in
 * markers multiply), no reference written so that it cannot be read here, and no picture inside it that is past these
 * bounds itself. `nested` is an SVG inside an SVG, which may hold no third one.
 */
function svgIsBounded (text: string, decode: (url: string) => Uint8Array | null, typeOf: (bytes: Uint8Array) => SniffedImageType | null, nested: boolean): boolean {
  if (/<!entity/i.test(text)) return false
  if ((text.match(/<(?:[^\s<>/:]+:)?use[\s/>]/g)?.length ?? 0) > MAX_SVG_USES) return false
  if (/<(?:[^\s<>/:]+:)?marker[\s/>]/.test(text) || /href\s*=\s*["'][^"']*&#/.test(text)) return false
  for (const url of text.match(/data:image\/[^"'()<>]*/gi) ?? []) {
    const bytes = decode(url)
    const type = bytes === null ? null : typeOf(bytes)
    if (bytes === null || type === null) return false
    if (type === 'image/svg+xml') {
      if (nested || !svgIsBounded(new TextDecoder().decode(bytes), decode, typeOf, true)) return false
    } else if (!rasterIsBounded(type, bytes)) return false
  }
  return true
}

function rasterIsBounded (type: Exclude<SniffedImageType, 'image/svg+xml'>, bytes: Uint8Array): boolean {
  return RASTER_SIZES[type](bytes).every(([width, height]) => width <= MAX_ICON_SIDE && height <= MAX_ICON_SIDE)
}

/** True when drawing `bytes`, an image of `type`, is bounded work. `decode` and `typeOf` read a picture inside an SVG. */
export function iconIsBounded (type: SniffedImageType, bytes: Uint8Array, decode: (url: string) => Uint8Array | null, typeOf: (bytes: Uint8Array) => SniffedImageType | null): boolean {
  return type === 'image/svg+xml' ? svgIsBounded(new TextDecoder().decode(bytes), decode, typeOf, false) : rasterIsBounded(type, bytes)
}
