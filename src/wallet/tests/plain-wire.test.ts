import { describe, expect, it } from 'vitest'
import type { PlainValue } from '../crypto.js'
import { decodePlain, encodePlain, encodePlainParts, MAX_PLAIN_DEPTH } from '../plain-wire.js'

const ROUND_TRIPS: readonly PlainValue[] = [
  null, true, 'text', 0, -1.5, 'ü€𝄞',
  new Uint8Array([0, 1, 255]), new Uint8Array(),
  [1, 'two', [null, new Uint8Array([9])]],
  { createdAt: 1_700_000_000, kind: 1, tags: [['t', 'orivon']], content: 'hello' },
  { $bytes: 'not bytes, a site\'s own field' },
  { $bytes: 'aa', other: 1 },
  { $$twice: { $once: 1 } }
]

describe('the text a Crypto is handed plain data as', () => {
  it.each(ROUND_TRIPS.map((value) => [JSON.stringify(value, (_key, item: unknown) => item instanceof Uint8Array ? `bytes:${Array.from(item).join(',')}` : item), value] as const))('carries %s both ways', (_name, value) => {
    const text = encodePlain(value, 100_000)
    expect(text).not.toBeNull()
    expect(decodePlain(text, 100_000)).toEqual(value)
  })

  it('writes bytes as hexadecimal under one key, and an object of a site\'s as itself', () => {
    expect(encodePlain(new Uint8Array([1, 171]), 100)).toBe('{"$bytes":"01ab"}')
    expect(encodePlain({ $bytes: '01ab' }, 100)).toBe('{"$$bytes":"01ab"}')
    expect(decodePlain('{"$$bytes":"01ab"}', 100)).toEqual({ $bytes: '01ab' })
  })

  it('refuses what is not plain data: a function, a class, NaN, a symbol, a bigint, a sparse hole or undefined', () => {
    for (const value of [() => 1, new Date(), Number.NaN, Infinity, Symbol('x'), 1n, undefined, new Map()]) {
      expect(encodePlain(value, 100)).toBeNull()
    }
  })

  it('refuses text that is too long, has a key the encoding keeps, or bytes that are not hexadecimal', () => {
    expect(encodePlain('x'.repeat(50), 10)).toBeNull()
    expect(decodePlain('"xxxxxxxxxxxxxxxxxxxx"', 10)).toBeUndefined()
    expect(decodePlain('{"$other":1}', 100)).toBeUndefined()
    expect(decodePlain('{"$bytes":"zz"}', 100)).toBeUndefined()
    expect(decodePlain('{"$bytes":"abc"}', 100)).toBeUndefined()
    expect(decodePlain('{"$bytes":5}', 100)).toBeUndefined()
    expect(decodePlain('not json', 100)).toBeUndefined()
    expect(decodePlain('', 100)).toBeUndefined()
    expect(decodePlain(5, 100)).toBeUndefined()
  })

  it('stops at a nesting depth and a count of values', () => {
    let deep: PlainValue = 1
    for (let level = 0; level < MAX_PLAIN_DEPTH + 2; level++) deep = [deep]
    expect(encodePlain(deep, 1_000_000)).toBeNull()
    expect(decodePlain(`${'['.repeat(MAX_PLAIN_DEPTH + 2)}1${']'.repeat(MAX_PLAIN_DEPTH + 2)}`, 1_000_000)).toBeUndefined()
    expect(encodePlain(Array.from({ length: 30_000 }, () => 0), 1_000_000)).toBeNull()
  })

  it('writes an object with no prototype as the plain object it is', () => {
    const bare = Object.assign(Object.create(null) as Record<string, PlainValue>, { a: 1 })
    expect(decodePlain(encodePlain(bare, 100), 100)).toEqual({ a: 1 })
  })

  it('reads a __proto__ key as a field of its own and never as the prototype', () => {
    const read = decodePlain('{"__proto__":{"polluted":true}}', 100) as Record<string, unknown>
    expect(Object.getPrototypeOf(read)).toBe(Object.prototype)
    expect(Object.hasOwn(read, '__proto__')).toBe(true)
    expect(({} as Record<string, unknown>)['polluted']).toBeUndefined()
  })
})

describe('bytes written beside the text', () => {
  const value = { name: 'sendPlan', args: [{ data: new Uint8Array([1, 2]), more: [new Uint8Array([3])], $part: 0 }] }

  it('are read back as they were, and the text holds none of them', () => {
    const written = encodePlainParts(value, 1_000, 4)
    expect(written?.parts).toHaveLength(2)
    expect(written?.text).not.toContain('$bytes')
    expect(decodePlain(written?.text, 1_000, written?.parts)).toEqual(value)
  })

  it('are refused when there are more than the reader takes, or the text is too long', () => {
    expect(encodePlainParts(value, 1_000, 1)).toBeNull()
    expect(encodePlainParts(value, 10, 4)).toBeNull()
  })

  it('cannot be named by a text without them, past their end or by anything but a whole number', () => {
    expect(decodePlain('{"$part":0}', 100)).toBeUndefined()
    expect(decodePlain('{"$part":1}', 100, [new Uint8Array()])).toBeUndefined()
    for (const index of ['"0"', '-1', '0.5', '"length"']) expect(decodePlain(`{"$part":${index}}`, 100, [new Uint8Array()])).toBeUndefined()
  })

  it('cannot be forged by an object of a site\'s own, which keeps its key', () => {
    const written = encodePlainParts({ $part: 0 }, 100, 4)
    expect(written).toEqual({ text: '{"$$part":0}', parts: [] })
    expect(decodePlain(written?.text, 100, [new Uint8Array([9])])).toEqual({ $part: 0 })
  })
})
