// What a file read from EthFS is. The chain keeps text and nothing about it: the web uploader writes base64, gzipped first for a
// name ending in .gz, and a file written another way is its own bytes. So the wrapping is read off the stored text, and the kind off
// the bytes. Pure; the library does the bounded decoding.

import { decodeStored } from './library/ethfs-library.js'

/** @typedef {'image' | 'svg' | 'html' | 'text' | 'font' | 'pdf' | 'manifest' | 'binary'} Kind */

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/
const MAX_DECODED = 16 * 1024 * 1024

/** @param {Uint8Array} bytes */
function looksBase64 (bytes) {
  if (bytes.length < 4 || bytes.length % 4 !== 0) return false
  return BASE64.test(new TextDecoder('latin1').decode(bytes))
}

/**
 * The bytes a stored text stands for: base64 undone when it is base64, and gunzipped when what comes out is gzip. `asStored` keeps
 * the text as the chain holds it. A text that only looks like base64 but does not decode is left as it is.
 * @param {Uint8Array} stored
 * @param {{ asStored?: boolean, base64?: boolean, gzip?: boolean }} [hint]  what is already known about it, as an example's entry says
 * @returns {{ bytes: Uint8Array, base64: boolean, gzip: boolean }}
 */
export function unwrap (stored, hint = {}) {
  if (hint.asStored === true) return { bytes: stored, base64: false, gzip: false }
  if (hint.base64 !== false && looksBase64(stored)) {
    try {
      const plain = decodeStored(stored, { base64: true, gzip: false }, MAX_DECODED)
      const zipped = plain.length > 2 && plain[0] === 0x1f && plain[1] === 0x8b
      if (zipped) return { bytes: decodeStored(stored, { base64: true, gzip: true }, MAX_DECODED), base64: true, gzip: true }
      return { bytes: plain, base64: true, gzip: false }
    } catch {
      return { bytes: stored, base64: false, gzip: false }
    }
  }
  return { bytes: stored, base64: false, gzip: false }
}

/** @param {Uint8Array} bytes @param {number[]} magic @param {number} [at] */
const startsWith = (bytes, magic, at = 0) => magic.every((byte, i) => bytes[at + i] === byte)

const LOOKED_AT = 65536

/** The text of the first 64 KiB, or null when the bytes are not UTF-8 text. A cut inside a character is the end of what was looked at, not an error. @param {Uint8Array} bytes */
function utf8Text (bytes) {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, LOOKED_AT), { stream: bytes.length > LOOKED_AT })
    // eslint-disable-next-line no-control-regex
    return /[\u0000-\u0008\u000e-\u001f]/.test(text) ? null : text
  } catch {
    return null
  }
}

/**
 * The image or font type in the first bytes of a file, or undefined.
 * @param {Uint8Array} bytes
 * @returns {{ kind: 'image' | 'font' | 'pdf', mime: string } | undefined}
 */
export function sniffBinary (bytes) {
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return { kind: 'image', mime: 'image/png' }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return { kind: 'image', mime: 'image/jpeg' }
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return { kind: 'image', mime: 'image/gif' }
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) return { kind: 'image', mime: 'image/webp' }
  if (startsWith(bytes, [0x77, 0x4f, 0x46, 0x32])) return { kind: 'font', mime: 'font/woff2' }
  if (startsWith(bytes, [0x77, 0x4f, 0x46, 0x46])) return { kind: 'font', mime: 'font/woff' }
  if (startsWith(bytes, [0x4f, 0x54, 0x54, 0x4f])) return { kind: 'font', mime: 'font/otf' }
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00])) return { kind: 'font', mime: 'font/ttf' }
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return { kind: 'pdf', mime: 'application/pdf' }
  return undefined
}

/**
 * @param {Uint8Array} bytes
 * @returns {{ kind: Kind, mime: string }}
 */
export function kindOf (bytes) {
  const binary = sniffBinary(bytes)
  if (binary !== undefined) return binary
  const text = utf8Text(bytes)
  if (text === null) return { kind: 'binary', mime: 'application/octet-stream' }
  const head = text.trimStart().slice(0, 512).toLowerCase()
  if (head.startsWith('<svg') || (head.startsWith('<?xml') && head.includes('<svg'))) return { kind: 'svg', mime: 'image/svg+xml' }
  if (head.startsWith('<!doctype html') || head.startsWith('<html')) return { kind: 'html', mime: 'text/html' }
  if (head.startsWith('{') && head.includes('"ethfs-folder/1"')) return { kind: 'manifest', mime: 'application/json' }
  return { kind: 'text', mime: 'text/plain' }
}

/** A name for a download when the file's own is not known: the pointer and the kind's usual extension. @param {string} stem @param {string} mime */
export function downloadName (stem, mime) {
  const extension = /** @type {Record<string, string>} */ ({
    'image/png': '.png', 'image/jpeg': '.jpg', 'image/gif': '.gif', 'image/webp': '.webp', 'image/svg+xml': '.svg',
    'font/woff2': '.woff2', 'font/woff': '.woff', 'font/otf': '.otf', 'font/ttf': '.ttf', 'application/pdf': '.pdf',
    'text/html': '.html', 'application/json': '.json', 'text/plain': '.txt'
  })[mime] ?? '.bin'
  return stem.includes('.') ? stem : `${stem}${extension}`
}
