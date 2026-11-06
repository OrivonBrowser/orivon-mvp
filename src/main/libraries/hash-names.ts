// The copies a text can name, for the sweep and for what a removal may delete: every SHA-256 it writes, in any of the forms another writer may use, and
// whether it holds a value that could encode one in a way this file does not read. Such a value makes the caller keep every copy it cannot account
// for: a stray file costs disk, and a removed one can break an integration.
import { readFileSync, statSync } from 'node:fs'
import { MAX_FILE_BYTES } from '../integrations/stored-file.js'

export interface Names {
  /** The hashes written, in lower case hexadecimal. */
  readonly hashes: ReadonlySet<string>
  /** Whether a value that is long enough to encode a hash, and is none of the forms read, was found. */
  readonly blind: boolean
}

export const NO_NAMES: Names = { hashes: new Set(), blind: false }

/** A SHA-256 in hexadecimal, bare or after the multihash prefix `1220`, as a word of its own. */
const HEX = /(?<![0-9a-f])(?:1220)?([0-9a-f]{64})(?![0-9a-f])/gi
const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'
const BASE58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz'
const MIN_RUN = 40
/** A run longer than this is no single encoded hash: it is read for the hexadecimal words in it, and the caller is told it holds a value it cannot read. */
const MAX_RUN = 4096

const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

function base32 (text: string): Uint8Array | undefined {
  const bytes: number[] = []
  let bits = 0
  let held = 0
  for (const char of text.toLowerCase()) {
    const at = BASE32.indexOf(char)
    if (at < 0) return undefined
    held = (held << 5) | at
    bits += 5
    if (bits >= 8) {
      bits -= 8
      bytes.push((held >> bits) & 0xff)
      held &= (1 << bits) - 1
    }
  }
  return Uint8Array.from(bytes)
}

function base58 (text: string): Uint8Array | undefined {
  let value = 0n
  for (const char of text) {
    const at = BASE58.indexOf(char)
    if (at < 0) return undefined
    value = value * 58n + BigInt(at)
  }
  const bytes: number[] = []
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 0xffn))
  for (const char of text) {
    if (char !== '1') break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}

function varint (bytes: Uint8Array, from: number): { readonly value: number, readonly next: number } | undefined {
  let value = 0
  for (let at = from, shift = 0; at < bytes.length && shift < 28; at += 1, shift += 7) {
    const byte = bytes[at] ?? 0
    value |= (byte & 0x7f) << shift
    if ((byte & 0x80) === 0) return { value, next: at + 1 }
  }
  return undefined
}

/** The digest of a multihash of SHA-256 that ends `bytes` (the whole of a CIDv0, or after the version and codec of a CIDv1), when it does. */
function multihashDigest (bytes: Uint8Array, from: number): string | undefined {
  const fn = varint(bytes, from)
  const size = fn === undefined ? undefined : varint(bytes, fn.next)
  if (fn?.value !== 0x12 || size?.value !== 0x20 || bytes.length - size.next !== 32) return undefined
  return hex(bytes.subarray(size.next))
}

function cidv1Digest (bytes: Uint8Array): string | undefined {
  const version = varint(bytes, 0)
  const codec = version?.value === 1 ? varint(bytes, version.next) : undefined
  return codec === undefined ? undefined : multihashDigest(bytes, codec.next)
}

/** The hashes one run of text encodes in a form this file reads: base64 or base64url of the 32 bytes, a CIDv1 in base32, a CIDv0, or the hexadecimal forms. */
function decodeRun (run: string): string[] {
  const found = new Set<string>()
  const parts = new Set<string>()
  for (const whole of [run, run.replace(/^\/+/, '').replace(/^(sha-?256|sha2-256)-/i, '')]) {
    parts.add(whole)
    for (const part of whole.split('/')) parts.add(part)
  }
  for (const part of parts) {
    if (part.length < MIN_RUN) continue
    if (/^[A-Za-z0-9+/_-]{43}=?$/.test(part)) {
      const bytes = Buffer.from(part.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
      if (bytes.length === 32) found.add(hex(bytes))
    } else if (/^[bB][a-zA-Z2-7]{57,63}$/.test(part)) {
      const bytes = base32(part.slice(1))
      const digest = bytes === undefined ? undefined : cidv1Digest(bytes)
      if (digest !== undefined) found.add(digest)
    } else if (part.length === 46 && part.startsWith('Qm')) {
      const bytes = base58(part)
      const digest = bytes === undefined ? undefined : multihashDigest(bytes, 0)
      if (digest !== undefined) found.add(digest)
    }
  }
  for (const word of run.matchAll(HEX)) found.add((word[1] ?? '').toLowerCase())
  return [...found]
}

/** The parts of a run that are long enough to encode a hash: split at the slash, since a path holds segments and a hash holds none. */
const segmentsOf = (run: string): string[] => run.split('/').filter((segment) => segment.length >= MIN_RUN)

/** Whether a character is one that hexadecimal, base64 (both alphabets), base32 and base58 are written in, or the `=` that pads base64. */
function inRun (code: number): boolean {
  return (code >= 48 && code <= 57) || (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 43 || code === 45 || code === 47 || code === 61 || code === 95
}

/** The runs of such characters that are long enough to encode a hash; found by a scan, since a pattern over a string of megabytes can overflow the stack. */
function * runsOf (text: string): Generator<string> {
  let start = -1
  for (let at = 0; at <= text.length; at += 1) {
    if (at < text.length && inRun(text.charCodeAt(at))) {
      if (start < 0) start = at
    } else if (start >= 0) {
      if (at - start >= MIN_RUN) yield text.slice(start, at)
      start = -1
    }
  }
}

/** What one string names. */
function scanString (text: string, into: { readonly hashes: Set<string>, blind: boolean }): void {
  for (const run of runsOf(text)) {
    if (run.length > MAX_RUN) {
      into.blind = true
      for (const word of run.matchAll(HEX)) into.hashes.add((word[1] ?? '').toLowerCase())
      continue
    }
    const decoded = decodeRun(run)
    for (const hash of decoded) into.hashes.add(hash)
    if (decoded.length === 0 && segmentsOf(run.replace(/^(sha-?256|sha2-256)-/i, '')).length > 0) into.blind = true
  }
}

/** The strings a JSON text holds, keys included, with their escapes read; for a text that does not parse, the text and the text with its `\\u` escapes read. */
function stringsOf (text: string): string[] {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return [text, text.replace(/\\u([0-9a-fA-F]{4})/g, (_match, code: string) => String.fromCharCode(parseInt(code, 16)))]
  }
  const strings: string[] = []
  const pending: unknown[] = [parsed]
  for (let value = pending.pop(); value !== undefined || pending.length > 0; value = pending.pop()) {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) for (const item of value as unknown[]) pending.push(item)
    else if (typeof value === 'object' && value !== null) {
      for (const [key, item] of Object.entries(value)) {
        strings.push(key)
        pending.push(item)
      }
    }
  }
  return strings
}

/** What the text `text` names. */
export function namesIn (text: string): Names {
  const into = { hashes: new Set<string>(), blind: false }
  for (const each of stringsOf(text)) scanString(each, into)
  return into
}

export function joinNames (...all: readonly Names[]): Names {
  return { hashes: new Set(all.flatMap((names) => [...names.hashes])), blind: all.some((names) => names.blind) }
}

/** The text of a file as the person's editor may have saved it: UTF-8, or UTF-16 with its mark; undefined for what is neither (a file with NULs and no mark). */
function textOfBytes (bytes: Buffer): string | undefined {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString('utf16le')
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return Buffer.from(bytes.subarray(2)).swap16().toString('utf16le')
  return bytes.includes(0) ? undefined : bytes.toString('utf8')
}

/** What the file at `path` names: nothing when it is not there, and undefined when it is there and cannot be told (too large, unreadable, not text). */
export function namesInFile (path: string): Names | undefined {
  try {
    if (statSync(path).size > MAX_FILE_BYTES) return undefined
    const text = textOfBytes(readFileSync(path))
    return text === undefined ? undefined : namesIn(text)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? NO_NAMES : undefined
  }
}
