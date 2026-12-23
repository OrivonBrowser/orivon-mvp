// A call's arguments and a Crypto's carry and answer are plain data (`PlainValue`), and a standard's types cannot describe plain
// data of any shape, so they cross to an installed Crypto as one JSON text. Bytes are written `{"$bytes":"<hex>"}`, and a key
// that begins with `$` gets one more `$` in front, so a site's own object can never pass for bytes. Both directions are bounded
// in length, depth and size, and refuse anything that is not plain data. Bytes too long for the text of one call go beside it as parts:
// the text then writes `{"$part": <index>}` for each, and the reader is handed the list.
import type { PlainValue } from './crypto.js'

/** Deepest nesting either direction reads or writes. */
export const MAX_PLAIN_DEPTH = 24
/** Most values (leaves and containers) either direction visits. */
export const MAX_PLAIN_VALUES = 20_000

const HEX = /^(?:[0-9a-f]{2})*$/
const BYTES_KEY = '$bytes'
const PART_KEY = '$part'

const hexOf = (bytes: Uint8Array): string => Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')

function bytesOfHex (text: string): Uint8Array | null {
  if (!HEX.test(text)) return null
  return Uint8Array.from(text.match(/../g) ?? [], (pair) => Number.parseInt(pair, 16))
}

interface Budget { values: number, readonly parts?: Uint8Array[], readonly unset?: boolean }

function toJson (value: unknown, depth: number, budget: Budget): unknown {
  budget.values += 1
  if (depth > MAX_PLAIN_DEPTH || budget.values > MAX_PLAIN_VALUES) throw new RangeError('too large')
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return value
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) throw new TypeError('not a number JSON writes')
    return value
  }
  if (value instanceof Uint8Array) return budget.parts === undefined ? { [BYTES_KEY]: hexOf(value) } : { [PART_KEY]: budget.parts.push(value.slice()) - 1 }
  if (Array.isArray(value)) return value.map((item) => (item === undefined && budget.unset === true ? null : toJson(item, depth + 1, budget)))
  if (typeof value === 'object' && [Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    const written: Record<string, unknown> = {}
    for (const [key, item] of Object.entries(value)) {
      if (item === undefined && budget.unset === true) continue
      Object.defineProperty(written, key.startsWith('$') ? `$${key}` : key, { value: toJson(item, depth + 1, budget), enumerable: true, writable: true, configurable: true })
    }
    return written
  }
  throw new TypeError('not plain data')
}

function fromJson (value: unknown, depth: number, budget: Budget): PlainValue {
  budget.values += 1
  if (depth > MAX_PLAIN_DEPTH || budget.values > MAX_PLAIN_VALUES) throw new RangeError('too large')
  if (value === null || typeof value === 'boolean' || typeof value === 'string' || typeof value === 'number') return value
  if (Array.isArray(value)) return value.map((item) => fromJson(item, depth + 1, budget))
  if (typeof value === 'object') {
    const entries = Object.entries(value)
    const [only] = entries
    if (only?.[0] === BYTES_KEY && entries.length === 1) {
      const bytes = typeof only[1] === 'string' ? bytesOfHex(only[1]) : null
      if (bytes === null) throw new TypeError('not bytes')
      return bytes
    }
    if (only?.[0] === PART_KEY && entries.length === 1) {
      const part = typeof only[1] === 'number' && Number.isSafeInteger(only[1]) ? budget.parts?.[only[1]] : undefined
      if (part === undefined) throw new TypeError('not a part')
      return part
    }
    const read: Record<string, PlainValue> = {}
    for (const [key, item] of entries) {
      if (key.startsWith('$') && !key.startsWith('$$')) throw new TypeError('a key the encoding keeps')
      Object.defineProperty(read, key.startsWith('$$') ? key.slice(1) : key, { value: fromJson(item, depth + 1, budget), enumerable: true, writable: true, configurable: true })
    }
    return read
  }
  throw new TypeError('not plain data')
}

/** The text of `value`, or null when it is not plain data, is too large, or the text would pass `maxLength`. */
export function encodePlain (value: unknown, maxLength: number): string | null {
  try {
    const text = JSON.stringify(toJson(value, 0, { values: 0 }))
    return typeof text === 'string' && text.length <= maxLength ? text : null
  } catch {
    return null
  }
}

/** `encodePlain` for a page's own call, read as JSON reads it: a member left `undefined` is one that is not there (a library builds `{ method, params }` and leaves `params` unset), and `undefined` in a list is null. */
export function encodeCall (value: unknown, maxLength: number): string | null {
  try {
    const text = JSON.stringify(toJson(value, 0, { values: 0, unset: true }))
    return typeof text === 'string' && text.length <= maxLength ? text : null
  } catch {
    return null
  }
}

/** A value written as a text and the bytes it refers to. */
export interface PlainParts {
  readonly text: string
  readonly parts: readonly Uint8Array[]
}

/** `value` with every byte string beside the text, for one whose text would not fit in `maxLength` with the bytes in it; null as `encodePlain` says, or when it holds more than `maxParts`. */
export function encodePlainParts (value: unknown, maxLength: number, maxParts: number): PlainParts | null {
  try {
    const parts: Uint8Array[] = []
    const text = JSON.stringify(toJson(value, 0, { values: 0, parts }))
    return typeof text === 'string' && text.length <= maxLength && parts.length <= maxParts ? { text, parts } : null
  } catch {
    return null
  }
}

/** The plain data `text` holds, or undefined when it is no text this file wrote, or is too large. `parts` are the bytes it refers to, when it has any. */
export function decodePlain (text: unknown, maxLength: number, parts?: readonly Uint8Array[]): PlainValue | undefined {
  if (typeof text !== 'string' || text.length === 0 || text.length > maxLength) return undefined
  try {
    return fromJson(JSON.parse(text), 0, { values: 0, ...(parts === undefined ? {} : { parts: [...parts] }) })
  } catch {
    return undefined
  }
}
