// The metadata a photo carries that the person may not know about: EXIF, XMP and IPTC in JPEG, PNG, WebP and HEIC, and the GPS position on its own.
// The structure of each format is walked for the places metadata lives; the pixels are never decoded. Stripping is not done: rewriting the bytes
// would publish something the person never previewed (README).

import { inflateSync } from 'node:zlib'
import { readTiff } from './exif.js'
import type { ExifReading } from './exif.js'
import type { Finding } from './types.js'

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'heic'

const HEIF_BRANDS = new Set(['heic', 'heix', 'hevc', 'hevx', 'heim', 'heis', 'mif1', 'msf1'])
const LATIN1 = new TextDecoder('latin1')
/** `length` bytes from `at` as text, one character a byte; a chunk's whole body can be asked for, so no argument list is built from it. */
const ascii = (bytes: Uint8Array, at: number, length: number): string => LATIN1.decode(bytes.subarray(at, at + length))
const be32 = (bytes: Uint8Array, at: number): number => ((bytes[at] ?? 0) * 2 ** 24) + ((bytes[at + 1] ?? 0) << 16) + ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0)
const le32 = (bytes: Uint8Array, at: number): number => ((bytes[at + 3] ?? 0) * 2 ** 24) + ((bytes[at + 2] ?? 0) << 16) + ((bytes[at + 1] ?? 0) << 8) + (bytes[at] ?? 0)

/** The format the bytes start as, by their signature. */
export function imageFormatOf (bytes: Uint8Array): ImageFormat | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  if (bytes.length >= 8 && ascii(bytes, 1, 3) === 'PNG' && bytes[0] === 0x89) return 'png'
  if (bytes.length >= 12 && ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 4) === 'WEBP') return 'webp'
  if (bytes.length >= 12 && ascii(bytes, 4, 4) === 'ftyp' && HEIF_BRANDS.has(ascii(bytes, 8, 4))) return 'heic'
  return undefined
}

/** What one image holds: the EXIF readings, and whether an XMP or an IPTC block is there. */
interface Found {
  exif: ExifReading[]
  xmp: boolean
  iptc: boolean
  /** An XMP packet that names a GPS position. */
  xmpGps: boolean
}

const noneFound = (): Found => ({ exif: [], xmp: false, iptc: false, xmpGps: false })

function indexOfAscii (bytes: Uint8Array, needle: string, from = 0): number {
  const first = needle.charCodeAt(0)
  for (let at = bytes.indexOf(first, from); at !== -1; at = bytes.indexOf(first, at + 1)) {
    let same = true
    for (let n = 1; n < needle.length && same; n += 1) same = bytes[at + n] === needle.charCodeAt(n)
    if (same) return at
  }
  return -1
}

function exifIn (found: Found, block: Uint8Array): void {
  const tiff = ascii(block, 0, 6) === 'Exif\0\0' ? block.subarray(6) : block
  found.exif.push(readTiff(tiff) ?? { gps: false, facts: [], damaged: true })
}

function xmpIn (found: Found, bytes: Uint8Array): void {
  found.xmp = true
  if (indexOfAscii(bytes, 'GPSLatitude') !== -1 || indexOfAscii(bytes, 'GPSLongitude') !== -1) found.xmpGps = true
}

function jpeg (bytes: Uint8Array, found: Found): void {
  let at = 2
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return
    const marker = bytes[at + 1] ?? 0
    if (marker === 0xff) { at += 1; continue }
    if (marker === 0xda || marker === 0xd9) return
    const length = ((bytes[at + 2] ?? 0) << 8) + (bytes[at + 3] ?? 0)
    if (length < 2 || at + 2 + length > bytes.length) return
    const payload = bytes.subarray(at + 4, at + 2 + length)
    if (marker === 0xe1) {
      if (ascii(payload, 0, 6) === 'Exif\0\0') exifIn(found, payload)
      else if (ascii(payload, 0, 29).startsWith('http://ns.adobe.com/xap/1.0/') || ascii(payload, 0, 34).startsWith('http://ns.adobe.com/xmp/extension/')) xmpIn(found, payload)
    } else if (marker === 0xed && ascii(payload, 0, 13) === 'Photoshop 3.0') {
      found.iptc ||= photoshopHasIptc(payload.subarray(14))
    }
    at += 2 + length
  }
}

/** The image resources of a Photoshop block: `8BIM`, an id, a padded name, a size and padded data; the resource 0x0404 is IPTC. */
function photoshopHasIptc (resources: Uint8Array): boolean {
  let at = 0
  while (at + 12 <= resources.length && ascii(resources, at, 4) === '8BIM') {
    const id = ((resources[at + 4] ?? 0) << 8) + (resources[at + 5] ?? 0)
    if (id === 0x0404) return true
    const nameLength = resources[at + 6] ?? 0
    at += 6 + 1 + nameLength + ((nameLength + 1) % 2)
    const size = be32(resources, at)
    at += 4 + size + (size % 2)
  }
  return false
}

/** The most an inflated text chunk may grow to. */
const MAX_PROFILE_BYTES = 1024 * 1024

/** The text of a PNG text chunk holding a raw profile, or undefined for a chunk that cannot be read (compressed text of another form, or a bomb). */
function profileText (type: string, data: Uint8Array, keywordLength: number): Uint8Array | undefined {
  if (type === 'tEXt') return data.subarray(keywordLength + 1)
  if (type !== 'zTXt' || data[keywordLength + 1] !== 0) return undefined
  try {
    return inflateSync(data.subarray(keywordLength + 2), { maxOutputLength: MAX_PROFILE_BYTES })
  } catch {
    return undefined
  }
}

/** An ImageMagick "raw profile": a name, a length and the profile in hexadecimal. */
function rawProfile (text: Uint8Array): Uint8Array {
  const body = ascii(text, 0, text.length).split('\n').slice(3).join('').replace(/[^0-9a-fA-F]/g, '')
  const out = new Uint8Array(Math.floor(body.length / 2))
  for (let n = 0; n < out.length; n += 1) out[n] = parseInt(body.slice(n * 2, n * 2 + 2), 16)
  return out
}

function png (bytes: Uint8Array, found: Found): void {
  let at = 8
  while (at + 12 <= bytes.length) {
    const length = be32(bytes, at)
    const type = ascii(bytes, at + 4, 4)
    if (at + 12 + length > bytes.length) return
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'eXIf') found.exif.push(readTiff(data) ?? { gps: false, facts: [], damaged: true })
    else if (type === 'iTXt' || type === 'tEXt' || type === 'zTXt') {
      const keyword = ascii(data, 0, Math.max(0, data.indexOf(0)))
      if (keyword === 'XML:com.adobe.xmp') xmpIn(found, data)
      else if (keyword === 'Raw profile type exif' || keyword === 'Raw profile type APP1') {
        const text = profileText(type, data, keyword.length)
        if (text === undefined) found.exif.push({ gps: false, facts: [], damaged: true })
        else exifIn(found, rawProfile(text))
      }
      else if (keyword === 'Raw profile type xmp') found.xmp = true
      else if (keyword === 'Raw profile type iptc') found.iptc = true
    }
    if (type === 'IEND') return
    at += 12 + length
  }
}

function webp (bytes: Uint8Array, found: Found): void {
  let at = 12
  while (at + 8 <= bytes.length) {
    const type = ascii(bytes, at, 4)
    const length = le32(bytes, at + 4)
    if (at + 8 + length > bytes.length) return
    const data = bytes.subarray(at + 8, at + 8 + length)
    if (type === 'EXIF') exifIn(found, data)
    else if (type === 'XMP ') xmpIn(found, data)
    at += 8 + length + (length % 2)
  }
}

function heic (bytes: Uint8Array, found: Found): void {
  for (let at = indexOfAscii(bytes, 'Exif\0\0'); at !== -1; at = indexOfAscii(bytes, 'Exif\0\0', at + 1)) {
    const reading = readTiff(bytes.subarray(at + 6))
    if (reading !== undefined) { found.exif.push(reading); break }
  }
  if (found.exif.length === 0) {
    for (const header of ['MM\0*\0\0\0\x08', 'II*\0\x08\0\0\0']) {
      const at = indexOfAscii(bytes, header)
      const reading = at === -1 ? undefined : readTiff(bytes.subarray(at))
      if (reading !== undefined && !reading.damaged) { found.exif.push(reading); break }
    }
  }
  if (indexOfAscii(bytes, '<x:xmpmeta') !== -1) xmpIn(found, bytes)
}

const WALKERS: Readonly<Record<ImageFormat, (bytes: Uint8Array, found: Found) => void>> = { jpeg, png, webp, heic }

const NAMES: Readonly<Record<string, string>> = { camera: 'camera', date: 'date', author: 'author', software: 'software', description: 'description', thumbnail: 'embedded thumbnail' }

/** The findings for an image: its GPS position on its own, and the other metadata it carries. */
export function scanImage (bytes: Uint8Array, path: string, format: ImageFormat = imageFormatOf(bytes) ?? 'jpeg'): readonly Finding[] {
  const found = noneFound()
  WALKERS[format](bytes, found)
  const out: Finding[] = []
  const gps = found.exif.some((reading) => reading.gps)
  if (gps || found.xmpGps) {
    out.push({ kind: 'location', severity: 'block', path, reason: `GPS position data in the photo (${gps ? 'EXIF' : 'XMP'}): it says where the photo was taken` })
  }
  const kinds: string[] = []
  const facts = new Set(found.exif.flatMap((reading) => reading.facts))
  if (found.exif.some((reading) => reading.damaged || reading.facts.length > 0)) kinds.push(facts.size === 0 ? 'EXIF' : `EXIF (${[...facts].map((fact) => NAMES[fact] ?? fact).join(', ')})`)
  if (found.xmp) kinds.push('XMP')
  if (found.iptc) kinds.push('IPTC')
  if (kinds.length > 0) out.push({ kind: 'image-metadata', severity: 'block', path, reason: `${kinds.join(' and ')} metadata inside the image` })
  return out
}
