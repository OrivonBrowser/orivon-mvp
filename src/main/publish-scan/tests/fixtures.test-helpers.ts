// Files for the scan's tests, built from pieces at run time: a fake secret is shaped like a real one and assembled here, so no literal in the
// repository is one a secret scanner would stop. A photo is the structure the rules read (segments, chunks, tags) and no pixels.

import { generateKeyPairSync } from 'node:crypto'
import type { FileAnswer, FolderAnswer, FolderListing, ReadFailure, ScanSource } from '../types.js'

const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) { out.set(part, at); at += part.length }
  return out
}
const u16 = (value: number): Uint8Array => Uint8Array.of(value >> 8, value & 0xff)
const u32 = (value: number): Uint8Array => Uint8Array.of((value >>> 24) & 0xff, (value >> 16) & 0xff, (value >> 8) & 0xff, value & 0xff)
const u32le = (value: number): Uint8Array => Uint8Array.of(value & 0xff, (value >> 8) & 0xff, (value >> 16) & 0xff, (value >>> 24) & 0xff)

/** One fake secret for each provider whose rule the scan runs, assembled from pieces. The key is the rule's short name. */
export const FAKE_SECRETS: Readonly<Record<string, string>> = {
  aws: ['AWS_SECRET_ACCESS_KEY="', 'q8Zx3Lm2Pv7Kd9Wt4Yb1', 'Nc6Rf0Hs5Jg/aE+UoXiB', '"'].join(''),
  github: ['gh', 'p_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join(''),
  slack: ['xo', 'xb-', '123456789012-1234567890123-', 'AbCdEfGhIjKlMnOpQrStUvWx'].join(''),
  npm: ['np', 'm_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8'].join(''),
  openai: ['sk-', 'A1b2C3d4E5f6G7h8I9j0', 'T3Blbk', 'FJ', 'K1l2M3n4O5p6Q7r8S9t0'].join(''),
  anthropic: ['sk-ant-', 'api03-', 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8S9t0U1v2W3x4Y5z6A7b8C9d0E1f2G3h4I5j6K7l8M9n0O1p2Q3r4S5t6U7-AbCdEfAA'].join(''),
  privatekey: generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  'privatekey-ed25519': generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  basicauth: ['https://user:', 'p4ssW0rdXyz9', '@example.org/path'].join(''),
  sendgrid: ['SG', '.', 'abcdefghijklmnopqrstuv', '.', 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG'].join(''),
  linear: ['lin_', 'api_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8S9t0'].join(''),
  shopify: ['shp', 'at_', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6'].join(''),
  stripe: ['sk_', 'live_', '4eC39HqLyjWDarjtT1zdp7dc'].join(''),
  'database-connection-string': ['DATABASE_URL=postgres://admin:', 's3cretPassw0rd', '@db.example.org:5432/app'].join(''),
  docker: ['dckr_', 'pat_', 'a1B2c3D4e5F6g7H8i9J0k1L2m3N'].join('')
}

/** A tag in a fake EXIF directory: only the number matters to the scan, so every value is a zero. */
function directory (tags: readonly number[], pointers: Readonly<Record<number, number>>, next = 0): Uint8Array {
  const entries = tags.map((tag) => concat(u16(tag), u16(4), u32(1), u32(pointers[tag] ?? 0)))
  return concat(u16(tags.length), ...entries, u32(next))
}

export interface TiffTags {
  readonly ifd0?: readonly number[]
  readonly exif?: readonly number[]
  readonly gps?: readonly number[]
  readonly thumbnail?: boolean
}

/** A big-endian TIFF structure with the directories asked for, as an EXIF block holds it. */
export function tiffOf ({ ifd0 = [], exif, gps, thumbnail = false }: TiffTags): Uint8Array {
  const withPointers = [...ifd0, ...(exif === undefined ? [] : [0x8769]), ...(gps === undefined ? [] : [0x8825])].sort((a, b) => a - b)
  const ifd0Size = 2 + withPointers.length * 12 + 4
  const exifAt = 8 + ifd0Size
  const exifSize = exif === undefined ? 0 : 2 + exif.length * 12 + 4
  const gpsAt = exifAt + exifSize
  const gpsSize = gps === undefined ? 0 : 2 + gps.length * 12 + 4
  const thumbAt = gpsAt + gpsSize
  return concat(
    text('MM'), u16(42), u32(8),
    directory(withPointers, { 0x8769: exifAt, 0x8825: gpsAt }, thumbnail ? thumbAt : 0),
    exif === undefined ? new Uint8Array() : directory(exif, {}),
    gps === undefined ? new Uint8Array() : directory(gps, {}),
    thumbnail ? directory([0x0201, 0x0202], {}) : new Uint8Array()
  )
}

const segment = (marker: number, payload: Uint8Array): Uint8Array => concat(Uint8Array.of(0xff, marker), u16(payload.length + 2), payload)
const JPEG_START = Uint8Array.of(0xff, 0xd8)
const JPEG_END = Uint8Array.of(0xff, 0xd9)
const SCAN = concat(Uint8Array.of(0xff, 0xda), u16(2), Uint8Array.of(1, 2, 3, 4))
export const XMP_PACKET = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'
export const XMP_WITH_GPS = '<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF><rdf:Description exif:GPSLatitude="45,28.5N" exif:GPSLongitude="9,11.2E"/></rdf:RDF></x:xmpmeta>'

export interface JpegParts {
  readonly exif?: Uint8Array
  readonly xmp?: string
  readonly iptc?: boolean
  readonly comment?: string
}

/** A JPEG made of the segments asked for and a short scan. */
export function jpegOf ({ exif, xmp, iptc = false, comment }: JpegParts = {}): Uint8Array {
  return concat(
    JPEG_START,
    exif === undefined ? new Uint8Array() : segment(0xe1, concat(text('Exif\0\0'), exif)),
    xmp === undefined ? new Uint8Array() : segment(0xe1, concat(text('http://ns.adobe.com/xap/1.0/\0'), text(xmp))),
    iptc ? segment(0xed, concat(text('Photoshop 3.0\0'), text('8BIM'), u16(0x0404), Uint8Array.of(0, 0), u32(4), Uint8Array.of(1, 2, 3, 4))) : new Uint8Array(),
    comment === undefined ? new Uint8Array() : segment(0xfe, text(comment)),
    SCAN,
    JPEG_END
  )
}

const crc = Uint8Array.of(0, 0, 0, 0)
const pngChunk = (type: string, data: Uint8Array): Uint8Array => concat(u32(data.length), text(type), data, crc)

export interface PngParts {
  readonly exif?: Uint8Array
  readonly xmp?: string
  readonly rawExif?: Uint8Array
  readonly text?: string
}

/** A PNG with the metadata chunks asked for, placed after the image data as editors write them. */
export function pngOf ({ exif, xmp, rawExif, text: plain }: PngParts = {}): Uint8Array {
  const hex = rawExif === undefined ? '' : [...rawExif].map((byte) => byte.toString(16).padStart(2, '0')).join('')
  return concat(
    Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a),
    pngChunk('IHDR', concat(u32(1), u32(1), Uint8Array.of(8, 2, 0, 0, 0))),
    pngChunk('IDAT', Uint8Array.of(0, 0, 0, 0, 0)),
    exif === undefined ? new Uint8Array() : pngChunk('eXIf', exif),
    xmp === undefined ? new Uint8Array() : pngChunk('iTXt', concat(text('XML:com.adobe.xmp'), Uint8Array.of(0, 0, 0, 0, 0), text(xmp))),
    rawExif === undefined ? new Uint8Array() : pngChunk('tEXt', concat(text('Raw profile type exif'), Uint8Array.of(0), text(`\nexif\n    ${String(rawExif.length)}\n${hex}\n`))),
    plain === undefined ? new Uint8Array() : pngChunk('tEXt', concat(text('Comment'), Uint8Array.of(0), text(plain))),
    pngChunk('IEND', new Uint8Array())
  )
}

const riffChunk = (type: string, data: Uint8Array): Uint8Array => concat(text(type), u32le(data.length), data, data.length % 2 === 1 ? Uint8Array.of(0) : new Uint8Array())

/** A WebP with an EXIF chunk and an XMP chunk when asked. */
export function webpOf ({ exif, xmp }: { readonly exif?: Uint8Array, readonly xmp?: string } = {}): Uint8Array {
  const body = concat(text('WEBP'), riffChunk('VP8 ', Uint8Array.of(1, 2, 3, 4)), exif === undefined ? new Uint8Array() : riffChunk('EXIF', concat(text('Exif\0\0'), exif)), xmp === undefined ? new Uint8Array() : riffChunk('XMP ', text(xmp)))
  return concat(text('RIFF'), u32le(body.length), body)
}

/** A HEIC: the file type box, and the Exif item and XMP packet where such a file keeps them. */
export function heicOf ({ exif, xmp }: { readonly exif?: Uint8Array, readonly xmp?: string } = {}): Uint8Array {
  const box = (type: string, payload: Uint8Array): Uint8Array => concat(u32(payload.length + 8), text(type), payload)
  return concat(
    box('ftyp', concat(text('heic'), u32(0), text('mif1heic'))),
    box('meta', Uint8Array.of(0, 0, 0, 0)),
    box('mdat', concat(new Uint8Array(32), exif === undefined ? new Uint8Array() : concat(u32(6), text('Exif\0\0'), exif), xmp === undefined ? new Uint8Array() : text(xmp), new Uint8Array(16)))
  )
}

export { concat, text }


/** A site held in memory as a scan reads it: paths with no leading slash, a folder for every prefix. */
export function memorySource (files: Readonly<Record<string, string | Uint8Array>>, options: { readonly failing?: Readonly<Record<string, ReadFailure>>, readonly more?: ReadonlySet<string>, readonly kinds?: Readonly<Record<string, FolderListing['kind']>>, readonly delay?: (path: string) => Promise<void> } = {}): ScanSource & { readonly reads: string[], readonly lists: string[] } {
  const bytes = new Map(Object.entries(files).map(([path, content]) => [path, typeof content === 'string' ? text(content) : content]))
  const reads: string[] = []
  const lists: string[] = []
  return {
    reads,
    lists,
    async folder (path): Promise<FolderAnswer> {
      lists.push(path)
      await options.delay?.(path)
      const failure = options.failing?.[`${path}/`]
      if (failure !== undefined) return { ok: false, failure }
      if (bytes.has(path)) return { ok: true, kind: 'file', entries: [], more: false }
      const prefix = path === '' ? '' : `${path}/`
      const children = new Map<string, FolderListing>()
      for (const [name, content] of bytes) {
        if (!name.startsWith(prefix)) continue
        const rest = name.slice(prefix.length)
        const slash = rest.indexOf('/')
        const child = slash === -1 ? rest : rest.slice(0, slash)
        children.set(child, { name: child, kind: options.kinds?.[`${prefix}${child}`] ?? (slash === -1 ? 'file' : 'folder'), size: slash === -1 ? content.length : 0 })
      }
      if (children.size === 0 && path !== '') return { ok: false, failure: 'not-found' }
      return { ok: true, kind: 'folder', entries: [...children.values()], more: options.more?.has(path) === true }
    },
    async file (path): Promise<FileAnswer> {
      reads.push(path)
      await options.delay?.(path)
      const failure = options.failing?.[path]
      if (failure !== undefined) return { ok: false, failure }
      const content = bytes.get(path)
      return content === undefined ? { ok: false, failure: 'not-found' } : { ok: true, bytes: content }
    }
  }
}
