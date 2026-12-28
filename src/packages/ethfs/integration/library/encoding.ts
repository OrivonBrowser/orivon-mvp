// What the stored text is wrapped in. The stored bytes are what the chain holds; the web uploader writes the file as base64 text
// (gzipped first when its filename ends in .gz), and a file written another way is its own bytes. The chain records neither, so the
// caller says which.

import { gzip, Z_BUF_ERROR, Z_NO_FLUSH, Z_OK, Z_STREAM_END, zlibInflate, zlibInflateEnd, zlibInflateInit2, ZStream } from 'pako'
import { DEFAULT_LIMITS } from './limits.js'
import { EthfsRefused } from './refused.js'

export interface StoredEncoding {
  readonly base64: boolean
  readonly gzip: boolean
}

export const RAW_ENCODING: StoredEncoding = { base64: false, gzip: false }

/** What the web uploader writes: base64 text, gzipped before that when the filename ends in `.gz`. */
export function uploaderEncoding (filename: string): StoredEncoding {
  return { base64: true, gzip: filename.endsWith('.gz') }
}

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const PAD = 0x3d
const INVALID = 0xff
const SIX_BITS = new Uint8Array(256).fill(INVALID)
for (let i = 0; i < BASE64_ALPHABET.length; i++) SIX_BITS[BASE64_ALPHABET.charCodeAt(i)] = i

function notBase64 (why: string): EthfsRefused {
  return new EthfsRefused('bad-encoding', `the stored text is not base64: ${why}`)
}

/** Standard base64 with padding, as one string: no whitespace, no line breaks, and padding bits that are zero, so one byte string has one spelling. */
export function decodeBase64 (text: Uint8Array): Uint8Array {
  if (text.length % 4 !== 0) throw notBase64('its length is not a multiple of 4')
  let pad = 0
  if (text.length > 0 && text[text.length - 1] === PAD) pad = text[text.length - 2] === PAD ? 2 : 1
  const out = new Uint8Array((text.length / 4) * 3 - pad)
  const lastGroup = text.length - 4
  let o = 0
  for (let i = 0; i < text.length; i += 4) {
    const padded = i === lastGroup ? pad : 0
    const a = SIX_BITS[text[i] as number] as number
    const b = SIX_BITS[text[i + 1] as number] as number
    const c = padded === 2 ? 0 : SIX_BITS[text[i + 2] as number] as number
    const d = padded >= 1 ? 0 : SIX_BITS[text[i + 3] as number] as number
    if ((a | b | c | d) > 63) throw notBase64(`the group at byte ${String(i)} has a byte outside the alphabet`)
    if ((padded === 2 && (b & 15) !== 0) || (padded === 1 && (c & 3) !== 0)) throw notBase64('the padding bits are not zero')
    const group = (a << 18) | (b << 12) | (c << 6) | d
    out[o++] = group >> 16
    if (padded < 2) out[o++] = (group >> 8) & 0xff
    if (padded < 1) out[o++] = group & 0xff
  }
  return out
}

export function encodeBase64 (bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(Math.ceil(bytes.length / 3) * 4)
  let o = 0
  for (let i = 0; i < bytes.length; i += 3) {
    const group = ((bytes[i] as number) << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0)
    out[o++] = BASE64_ALPHABET.charCodeAt(group >> 18)
    out[o++] = BASE64_ALPHABET.charCodeAt((group >> 12) & 63)
    out[o++] = i + 1 < bytes.length ? BASE64_ALPHABET.charCodeAt((group >> 6) & 63) : PAD
    out[o++] = i + 2 < bytes.length ? BASE64_ALPHABET.charCodeAt(group & 63) : PAD
  }
  return out
}

const INFLATE_CHUNK = 64 * 1024
const GZIP_ONLY = 15 + 16

function badGzip (why: string): EthfsRefused {
  return new EthfsRefused('bad-gzip', `the stored text is not a whole gzip member: ${why}`)
}

/**
 * Inflates one gzip member. Output past `maxBytes` is refused as it is produced (a small gzip can hold gigabytes), and so are bytes after the
 * member's end, a second member, a truncated stream and a failed checksum.
 */
export function gunzipBounded (input: Uint8Array, maxBytes: number = DEFAULT_LIMITS.maxDecodedBytes): Uint8Array {
  const stream = new ZStream()
  if (zlibInflateInit2(stream, GZIP_ONLY) !== Z_OK) throw badGzip('the decoder did not start')
  stream.input = input
  stream.next_in = 0
  stream.avail_in = input.length
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      stream.output = new Uint8Array(INFLATE_CHUNK)
      stream.next_out = 0
      stream.avail_out = INFLATE_CHUNK
      const waiting = stream.avail_in
      const status = zlibInflate(stream, Z_NO_FLUSH)
      total += stream.next_out
      if (total > maxBytes) throw new EthfsRefused('bomb', `the stored text inflates past ${String(maxBytes)} bytes`)
      if (stream.next_out > 0) chunks.push(stream.output.subarray(0, stream.next_out))
      if (status === Z_STREAM_END) break
      if (status !== Z_OK && status !== Z_BUF_ERROR) throw badGzip(stream.msg !== '' ? stream.msg : 'the data is corrupt')
      if (stream.avail_in === waiting && stream.next_out === 0) throw badGzip('it ends before the member does')
    }
  } finally {
    zlibInflateEnd(stream)
  }
  if (stream.avail_in > 0) throw new EthfsRefused('trailing-data', `${String(stream.avail_in)} bytes follow the end of the gzip member`)
  const out = new Uint8Array(total)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** The file a person stored: base64 undone, then gunzipped, in that order. Raw text comes back as the same array. */
export function decodeStored (stored: Uint8Array, encoding: StoredEncoding, maxBytes: number = DEFAULT_LIMITS.maxDecodedBytes): Uint8Array {
  const unwrapped = encoding.base64 ? decodeBase64(stored) : stored
  return encoding.gzip ? gunzipBounded(unwrapped, maxBytes) : unwrapped
}

/** What the web uploader keeps in a `FileCreated` event: JSON, keys in this order, the ones that are not set left out. */
export interface UploadMetadata {
  readonly type?: string
  readonly encoding?: 'base64'
  readonly compression?: 'gzip'
  readonly license?: string
}

export interface Upload {
  readonly filename: string
  /** The text to store: base64, as the uploader writes it. */
  readonly content: Uint8Array
  readonly metadata: Uint8Array
}

/** A file prepared as the web uploader does: gzipped first (and `.gz` added to the name) when asked, then base64. */
export function encodeUpload (original: Uint8Array, filename: string, options: { readonly gzip?: boolean, readonly type?: string, readonly license?: string } = {}): Upload {
  const gzipped = options.gzip === true
  const metadata: UploadMetadata = {
    ...(options.type === undefined ? {} : { type: options.type }),
    encoding: 'base64',
    ...(gzipped ? { compression: 'gzip' as const } : {}),
    ...(options.license === undefined ? {} : { license: options.license })
  }
  return {
    filename: gzipped ? `${filename}.gz` : filename,
    content: encodeBase64(gzipped ? gzip(original) : original),
    metadata: new TextEncoder().encode(JSON.stringify(metadata))
  }
}
