// Image files built byte by byte for the tests of what an icon may be: headers that declare a size, and SVG text.
import { deflateSync, crc32 } from 'node:zlib'

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])

function chunk (type: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8)
  head.writeUInt32BE(data.length, 0)
  head.write(type, 4, 'latin1')
  const tail = Buffer.alloc(4)
  tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0)
  return Buffer.concat([head, data, tail])
}

/** A PNG that declares `width` by `height` pixels and, when it is small, holds them: a solid colour a browser decodes. */
export function pngOf (width: number, height: number, colour: readonly [number, number, number] = [30, 120, 220]): Uint8Array {
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2, 0, 0, 0], 8)
  const small = width * height <= 1024 * 1024
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: width }, () => colour).flat())])
  const rows = small ? Buffer.concat(Array.from({ length: height }, () => row)) : Buffer.alloc(0)
  return new Uint8Array(Buffer.concat([PNG_SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]))
}

/** A WebP header of one of its three layouts that declares `width` by `height`; the picture itself is not there. */
export function webpOf (layout: 'VP8X' | 'VP8L' | 'VP8 ', width: number, height: number): Uint8Array {
  const body = Buffer.alloc(40)
  body.write(layout, 0, 'latin1')
  if (layout === 'VP8X') {
    body.writeUIntLE(width - 1, 12, 3)
    body.writeUIntLE(height - 1, 15, 3)
  } else if (layout === 'VP8L') {
    body[8] = 0x2f
    body.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 9)
  } else {
    body.set([0x9d, 0x01, 0x2a], 11)
    body.writeUInt16LE(width, 14)
    body.writeUInt16LE(height, 16)
  }
  const riff = Buffer.alloc(12)
  riff.write('RIFF', 0, 'latin1')
  riff.writeUInt32LE(body.length + 4, 4)
  riff.write('WEBP', 8, 'latin1')
  return new Uint8Array(Buffer.concat([riff, body]))
}

/** An ICO of one image: the file's header, one entry, and `image`. */
export function icoOf (image: Uint8Array, declaredLength = image.length): Uint8Array {
  const header = Buffer.alloc(22)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(1, 4)
  header[6] = 16
  header[7] = 16
  header.writeUInt32LE(declaredLength, 14)
  header.writeUInt32LE(22, 18)
  return new Uint8Array(Buffer.concat([header, image]))
}

export const text = (value: string): Uint8Array => new TextEncoder().encode(value)

/** An SVG with `inner` in its root, and a plain shape so it draws something. */
export const svgOf = (inner = '', attributes = ''): string => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"${attributes}>${inner}<rect width="16" height="16" fill="#2a6"/></svg>`
