// Reads one value of a link (a path, a query value, an entry of a bech32 text) with a value kind of a link-scheme file. Plain functions of a string:
// the kinds are encodings with bounds, and what a tag stands for is the file's business, never this code's.

import { createHash } from 'node:crypto'
import { bech32, bech32m, createBase58check } from '@scure/base'
import { sizeFits, type Base58Rule, type Bech32Rule, type EntryRule, type ValueKind } from '../../standards/link-schemes/link-values.js'

/** What a value that matched carries: its tag, when the kind has one. */
export interface Matched {
  readonly tag?: string
}

const base58check = createBase58check((data) => createHash('sha256').update(data).digest())
const compiled = new Map<string, RegExp>()

/** The pattern as the whole of a value; patterns come from validated files, so the cache is as small as the files. */
function anchored (source: string, flags: string): RegExp {
  const key = `${flags}/${source}`
  let found = compiled.get(key)
  if (found === undefined) {
    found = new RegExp(`^(?:${source})$`, flags)
    compiled.set(key, found)
  }
  return found
}

/** The match of `text` with `kind`, or undefined when it is not a value of that kind. */
export function readValue (text: string, kind: ValueKind): Matched | undefined {
  if ('pattern' in kind) return anchored(kind.pattern, kind.flags ?? '').test(text) ? tagged(kind.tag) : undefined
  if ('decimal' in kind) return decimal(text, kind.decimal) ? tagged(kind.tag) : undefined
  if ('bech32' in kind) return readBech32(text, kind.bech32)
  if ('base58check' in kind) return readBase58(text, kind.base58check)
  return readUrl(text, kind.url.schemes)
}

const tagged = (tag: string | undefined): Matched => (tag === undefined ? {} : { tag })

/** Digits, an optional point and at most `places` decimals, no leading zero, and no more than `max` whole units. */
function decimal (text: string, rule: { readonly places: number, readonly max: number }): boolean {
  const match = anchored(String.raw`(0|[1-9]\d*)(?:\.\d{1,${rule.places}})?`, '').exec(text)
  if (match === null || match[1]!.length > String(rule.max).length) return false
  const [whole = '', fraction = ''] = text.split('.')
  const scale = 10n ** BigInt(rule.places)
  return BigInt(whole) * scale + BigInt(fraction.padEnd(rule.places, '0') || '0') <= BigInt(rule.max) * scale
}

function readUrl (text: string, schemes: readonly string[]): Matched | undefined {
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return undefined
  }
  const plain = url.username === '' && url.password === '' && url.hash === '' && url.hostname !== ''
  return plain && schemes.includes(url.protocol.slice(0, -1)) ? {} : undefined
}

function readBase58 (text: string, rule: Base58Rule): Matched | undefined {
  if (rule.length !== undefined && !sizeFits(rule.length, text.length)) return undefined
  let bytes: Uint8Array
  try {
    bytes = base58check.decode(text)
  } catch {
    return undefined
  }
  const tag = bytes.length === 0 || !sizeFits(rule.bytes, bytes.length) ? undefined : rule.versions[String(bytes[0])]
  return tag === undefined ? undefined : { tag }
}

function decodeBech32 (text: string, rule: Bech32Rule): { hrp: string, words: number[], variant: 'bech32' | 'bech32m' } | undefined {
  if (rule.variant !== 'bech32m') {
    const decoded = bech32.decodeUnsafe(text, rule.max)
    if (decoded !== undefined) return { hrp: decoded.prefix, words: decoded.words, variant: 'bech32' }
  }
  if (rule.variant !== 'bech32') {
    const decoded = bech32m.decodeUnsafe(text, rule.max)
    if (decoded !== undefined) return { hrp: decoded.prefix, words: decoded.words, variant: 'bech32m' }
  }
  return undefined
}

function hrpTag (hrp: string, names: Readonly<Record<string, string>>): string | undefined {
  for (const [key, tag] of Object.entries(names)) {
    if (key.length > 2 && key.startsWith('/') && key.endsWith('/') ? anchored(key.slice(1, -1), '').test(hrp) : key === hrp) return tag
  }
  return undefined
}

function readBech32 (text: string, rule: Bech32Rule): Matched | undefined {
  const decoded = decodeBech32(text, rule)
  if (decoded === undefined) return undefined
  const tag = rule.hrp === undefined ? undefined : hrpTag(decoded.hrp, rule.hrp)
  if (rule.hrp !== undefined && tag === undefined) return undefined
  const { words } = decoded
  if (rule.version !== undefined && (words[0] === undefined || !sizeFits(rule.version, words[0]))) return undefined
  if (rule.words !== undefined && !sizeFits(rule.words, words.length)) return undefined
  if (rule.bytes !== undefined || rule.entries !== undefined) {
    const bytes = bech32.fromWordsUnsafe(rule.version === undefined ? words : words.slice(1))
    if (bytes === undefined || (rule.bytes !== undefined && !sizeFits(rule.bytes, bytes.length))) return undefined
    if (rule.entries !== undefined && !readEntries(bytes, rule.entries)) return undefined
  }
  return tagged(tag)
}

interface Entry {
  readonly type: number
  readonly value: Uint8Array
}

/** Type-length-value entries to the end, or undefined when one is cut short. */
function entriesOf (bytes: Uint8Array): Entry[] | undefined {
  const entries: Entry[] = []
  let at = 0
  while (at < bytes.length) {
    const length = bytes[at + 1]
    if (length === undefined || at + 2 + length > bytes.length) return undefined
    entries.push({ type: bytes[at]!, value: bytes.slice(at + 2, at + 2 + length) })
    at += 2 + length
  }
  return entries
}

function textOf (value: Uint8Array, as: 'ascii' | 'utf8'): string | undefined {
  if (as === 'ascii') return value.some((byte) => byte < 0x21 || byte > 0x7e) ? undefined : String.fromCharCode(...value)
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(value)
  } catch {
    return undefined
  }
}

function readEntries (bytes: Uint8Array, rules: Readonly<Record<string, EntryRule>>): boolean {
  const entries = entriesOf(bytes)
  if (entries === undefined) return false
  for (const [type, rule] of Object.entries(rules)) {
    const found = entries.filter((entry) => entry.type === Number(type))
    if (!sizeFits(rule.count ?? 1, found.length)) return false
    for (const { value } of found) {
      if (rule.bytes !== undefined && !sizeFits(rule.bytes, value.length)) return false
      const text = rule.text === undefined ? undefined : textOf(value, rule.text)
      if (rule.text !== undefined && text === undefined) return false
      if (text !== undefined && rule.values !== undefined && !rule.values.some((kind) => readValue(text, kind) !== undefined)) return false
    }
  }
  return true
}
