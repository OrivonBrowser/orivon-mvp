// An icon is drawn by the browser's own window, so it is one only while drawing it is bounded work.

import { describe, expect, it } from 'vitest'
import { toDataUrl } from '../favicon-format.js'
import { MAX_ICON_SIDE, MAX_SVG_REPEATS } from '../icon-bounds.js'

const ascii = (text: string): number[] => [...Buffer.from(text, 'latin1')]
const be32 = (n: number): number[] => [n >>> 24, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const be16 = (n: number): number[] => [n >>> 8, n & 255]
const le16 = (n: number): number[] => [n & 255, n >>> 8]
const le32 = (n: number): number[] => [...le16(n & 0xffff), ...le16(n >>> 16)]
const le24 = (n: number): number[] => [n & 255, (n >>> 8) & 255, n >>> 16]

const png = (w: number, h: number): number[] => [0x89, ...ascii('PNG\r\n\x1a\n'), ...be32(13), ...ascii('IHDR'), ...be32(w), ...be32(h), 8, 6, 0, 0, 0]
const bitmapHeader = (w: number, h: number): number[] => [...le32(40), ...le32(w), ...le32(h), ...Array(28).fill(0)]
const ico = (image: number[]): number[] => [0, 0, 1, 0, 1, 0, 32, 32, 0, 0, 1, 0, 32, 0, ...le32(image.length), ...le32(22), ...image]

const RASTERS: Record<string, (w: number, h: number) => number[]> = {
  PNG: png,
  JPEG: (w, h) => [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, ...be16(h), ...be16(w), 1, 1, 17, 0],
  'GIF screen': (w, h) => [...ascii('GIF89a'), ...le16(w), ...le16(h), 0, 0, 0, 0x3b],
  'GIF frame': (w, h) => [...ascii('GIF89a'), ...le16(1), ...le16(1), 0, 0, 0, 0x2c, 0, 0, 0, 0, ...le16(w), ...le16(h), 0, 2, 0, 0x3b],
  BMP: (w, h) => [...ascii('BM'), ...Array(12).fill(0), ...bitmapHeader(w, h)],
  'ICO with a bitmap': (w, h) => ico(bitmapHeader(w, h * 2)),
  'ICO with a PNG': (w, h) => ico(png(w, h)),
  'WebP extended': (w, h) => [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8X'), ...le32(10), 0, 0, 0, 0, ...le24(w - 1), ...le24(h - 1)],
  'WebP lossless': (w, h) => [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8L'), ...le32(5), 0x2f, ...le32((w - 1) | ((h - 1) << 14)), 0, 0, 0, 0, 0],
  AVIF: (w, h) => [...be32(16), ...ascii('ftypavif'), ...be32(0), ...be32(20), ...ascii('ispe'), ...be32(0), ...be32(w), ...be32(h)]
}

describe('a raster icon', () => {
  it.each(Object.entries(RASTERS))('%s: kept at the largest side allowed, refused past it', (_name, make) => {
    expect(toDataUrl(new Uint8Array(make(MAX_ICON_SIDE, MAX_ICON_SIDE)))).not.toBeNull()
    expect(toDataUrl(new Uint8Array(make(MAX_ICON_SIDE + 1, 16)))).toBeNull()
    expect(toDataUrl(new Uint8Array(make(16, MAX_ICON_SIDE + 1)))).toBeNull()
  })
})

describe('an SVG icon', () => {
  const svg = (inner: string): Uint8Array => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg">${inner}</svg>`)
  const uses = (count: number): string => '<use href="#a"/>'.repeat(count)
  const image = (type: string, bytes: Uint8Array | number[]): string => `<image href="data:${type};base64,${Buffer.from(bytes).toString('base64')}"/>`

  it('is kept with gradients, a few uses and a picture inside it', () => {
    const inner = `<linearGradient id="g"/>${'<path fill="url(#g)"/>'.repeat(200)}${uses(MAX_SVG_REPEATS)}<user/>${image('image/png', png(512, 512))}`
    expect(toDataUrl(svg(inner))).not.toBeNull()
    expect(toDataUrl(svg(image('image/svg+xml', svg(uses(2)))))).not.toBeNull()
  })

  it('is kept with a few masks, a stylesheet that names one, and a picture whose base64 is broken into lines', () => {
    expect(toDataUrl(svg(`<mask id="m"><use href="#a"/></mask>${'<path mask="url(#m)"/>'.repeat(20)}`))).not.toBeNull()
    expect(toDataUrl(svg(`<style>.a{mask:url(#m)}</style><mask id="m"/>${'<path class="a"/>'.repeat(20)}`))).not.toBeNull()
    expect(toDataUrl(svg(`<style>.a{fill:red}</style>${'<path class="a" id="mask"/>'.repeat(200)}`))).not.toBeNull()
    const base64 = Buffer.from(png(512, 512)).toString('base64')
    expect(toDataUrl(svg(`<image href="data:image/png;base64,${base64.slice(0, 20)}&#10;${base64.slice(20)}"/>`))).not.toBeNull()
  })

  it.each([
    ['more masks than the bound', '<path mask="url(#m)"/>'.repeat(MAX_SVG_REPEATS + 1)],
    ['more masks in style attributes', '<path style="mask : url(#m)"/>'.repeat(MAX_SVG_REPEATS + 1)],
    ['masks a stylesheet puts on every element', `<style><![CDATA[path{mask:url(#m)}]]></style>${'<path/>'.repeat(MAX_SVG_REPEATS + 1)}`],
    ['a filter that draws an element again', '<filter><feImage href="#a"/></filter>'],
    ['more uses than the bound', uses(MAX_SVG_REPEATS + 1)],
    ['uses written with a prefix', '<s:use href="#a"/>'.repeat(MAX_SVG_REPEATS + 1)],
    ['a marker', '<marker id="m"/>'],
    ['a reference spelled in character references', '<image href="&#100;ata:x"/>'],
    ['a picture inside it that is too large', image('image/png', png(60_000, 60_000))],
    ['an SVG inside it past the same bounds', image('image/svg+xml', svg(uses(MAX_SVG_REPEATS + 1)))],
    ['an SVG inside an SVG inside it', image('image/svg+xml', svg(image('image/svg+xml', svg(''))))]
  ])('is refused with %s', (_name, inner) => {
    expect(toDataUrl(svg(inner))).toBeNull()
  })
})
