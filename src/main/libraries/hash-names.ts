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
/** How many runs of one text are read in full. */
const MAX_RUNS = 10_000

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

/** Hexadecimal pairs joined by a colon, a space or a hyphen, as a fingerprint is written. */
const PAIRS = /(?:[0-9a-f]{2}[: -]){31}[0-9a-f]{2}/gi
/** The lengths of a piece of a run that can be a hash in a form read: the shortest bare base58 digest to a CIDv1 with a long codec and a prefix. */
const WINDOW_MIN = 42
const WINDOW_MAX = 70
/** A run with more slashes than this is a path: it is not cut into windows, and its parts are not read. */
const MAX_SLASHES = 24
/** How many numbers in a list, or numbered members in an object, are taken for the bytes of something. */
const MIN_NUMBERS = 8
/** A number at least this large holds more than the digits of a time or a count. */
const BIG_NUMBER = 1e15

const toSet = (hashes: Set<string>, ...found: string[]): void => { for (const each of found) hashes.add(each.toLowerCase()) }

/** The base36 digits of a multibase `k` value, as bytes. */
function base36 (text: string): Uint8Array | undefined {
  if (!/^[0-9a-z]+$/.test(text)) return undefined
  let value = 0n
  for (const char of text) value = value * 36n + BigInt(parseInt(char, 36))
  const bytes: number[] = []
  for (; value > 0n; value >>= 8n) bytes.unshift(Number(value & 0xffn))
  return Uint8Array.from(bytes)
}

/** What a piece of text is, as a whole, in a form this file reads: the digests it encodes (base64 or base64url, base58 of the digest alone, a CIDv1 in base32, base36 or base58, a CIDv0), and whether it is a name of a node or a key that holds no digest of a module. */
function readPiece (piece: string): { readonly digests: string[], readonly known: boolean } {
  const text = piece.replace(/^(sha-?256|sha2-256)-/i, '')
  const digests: string[] = []
  let known = false
  const take = (bytes: Uint8Array | undefined, digest: (bytes: Uint8Array) => string | undefined): void => {
    const each = bytes === undefined ? undefined : digest(bytes)
    if (each !== undefined) digests.push(each)
  }
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
    const bytes = Buffer.from(text.replace(/-/g, '+').replace(/_/g, '/'), 'base64')
    if (bytes.length === 32) digests.push(hex(bytes))
  }
  if (text.length >= 42 && text.length <= 60 && /^[1-9A-HJ-NP-Za-km-z]+$/.test(text)) {
    const bytes = base58(text)
    take(bytes, (each) => each.length === 32 ? hex(each) : multihashDigest(each, 0))
    // A node's identifier is a multihash of the identity function: it holds a key, never a module.
    known ||= bytes !== undefined && bytes[0] === 0 && bytes[1] === bytes.length - 2
  }
  if (/^[bB][a-zA-Z2-7]{57,63}$/.test(text)) take(base32(text.slice(1)), cidv1Digest)
  if (/^z[1-9A-HJ-NP-Za-km-z]{47,60}$/.test(text)) take(base58(text.slice(1)), cidv1Digest)
  if (/^k[0-9a-z]{49,62}$/.test(text)) {
    const bytes = base36(text.slice(1))
    // The name of a node (a libp2p key) is a CIDv1 of codec 0x72.
    known ||= bytes !== undefined && bytes[0] === 1 && bytes[1] === 0x72
    take(bytes, cidv1Digest)
  }
  return { digests, known: known || digests.length > 0 }
}

/**
 * Reads the hashes a run writes into `hashes`, and says whether part of it is a value this file does not read. Every hash it reads is blanked out of the
 * run, so what is left is exactly what was not read: a run that holds a hash beside another value is told apart from one that holds only a hash.
 */
function readRun (run: string, hashes: Set<string>): boolean {
  const chars = [...run]
  const blank = (from: number, to: number): void => { for (let at = from; at < to; at += 1) chars[at] = ' ' }
  for (const [words, group] of [[run.matchAll(PAIRS), 0], [run.matchAll(HEX), 1]] as const) {
    for (const match of words) {
      toSet(hashes, group === 0 ? match[0].replace(/[: -]/g, '') : match[1] ?? '')
      blank(match.index, match.index + match[0].length)
    }
  }
  let blind = false
  for (const token of chars.join('').matchAll(/[^ ]+/g)) {
    const text = token[0]
    if (text.length < MIN_RUN) continue
    if (/^[0-9a-f]+$/i.test(text) && text.length > 64 && text.length <= 80) {
      toSet(hashes, text.slice(0, 64), text.slice(-64))
      blank(token.index, token.index + text.length)
      continue
    }
    const slashes = [...text].flatMap((char, at) => char === '/' ? [at] : [])
    if (slashes.length > MAX_SLASHES) { blind = true; continue }
    // A hash read beside another leaves the hyphen or underscore that joined them at the edge of what is left.
    const edge = (at: number): boolean => text.charAt(at) === '-' || text.charAt(at) === '_'
    for (const from of [0, ...(edge(0) ? [1] : []), ...slashes.map((at) => at + 1)]) {
      for (const to of [...slashes, text.length, ...(edge(text.length - 1) ? [text.length - 1] : [])]) {
        if (to - from < WINDOW_MIN || to - from > WINDOW_MAX) continue
        const piece = readPiece(text.slice(from, to))
        if (!piece.known) continue
        toSet(hashes, ...piece.digests)
        blank(token.index + from, token.index + to)
      }
    }
  }
  return blind || chars.join('').split(' ').some((piece) => piece.length >= MIN_RUN)
}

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

interface Scan {
  readonly hashes: Set<string>
  blind: boolean
  /** How many runs have been read: past `MAX_RUNS` the rest are only searched for hexadecimal words, since a text of megabytes made of runs would hold the main thread. */
  runs: number
}

/** What one string names. */
function scanString (text: string, into: Scan): void {
  for (const match of text.matchAll(PAIRS)) toSet(into.hashes, match[0].replace(/[: -]/g, ''))
  for (const run of runsOf(text)) {
    into.runs += 1
    if (run.length > MAX_RUN || into.runs > MAX_RUNS) {
      into.blind = true
      for (const word of run.matchAll(HEX)) toSet(into.hashes, word[1] ?? '')
    } else if (readRun(run, into.hashes)) into.blind = true
  }
}

/** Whether a list or an object holds the bytes of something as numbers: a list of numbers, or members named by their place. */
function holdsNumbers (value: object): boolean {
  if (Array.isArray(value)) return value.length >= MIN_NUMBERS && (value as unknown[]).every((item) => typeof item === 'number')
  return Object.entries(value).filter(([key, item]) => typeof item === 'number' && /^\d+$/.test(key)).length >= MIN_NUMBERS
}

/** Reads every string a JSON text holds, keys included, with their escapes read, and notes a number that could hold a hash; for a text that does not parse, the text and the text with its `\u` escapes read. */
function scanText (text: string, into: Scan): void {
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    scanString(text, into)
    scanString(text.replace(/\\u([0-9a-fA-F]{4})/g, (_match, code: string) => String.fromCharCode(parseInt(code, 16))), into)
    if (/(?:\d+\s*,\s*){7}\d+/.test(text)) into.blind = true
    return
  }
  const pending: unknown[] = [parsed]
  for (let value = pending.pop(); value !== undefined || pending.length > 0; value = pending.pop()) {
    if (typeof value === 'string') scanString(value, into)
    else if (typeof value === 'number') into.blind ||= Math.abs(value) >= BIG_NUMBER
    else if (typeof value === 'object' && value !== null) {
      into.blind ||= holdsNumbers(value)
      if (Array.isArray(value)) for (const item of value as unknown[]) pending.push(item)
      else {
        for (const [key, item] of Object.entries(value)) {
          scanString(key, into)
          pending.push(item)
        }
      }
    }
  }
}

/** What the text `text` names. */
export function namesIn (text: string): Names {
  const into: Scan = { hashes: new Set<string>(), blind: false, runs: 0 }
  scanText(text, into)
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
