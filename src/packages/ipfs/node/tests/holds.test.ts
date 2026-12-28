import { describe, expect, it } from 'vitest'
import { HOLDS_KEY, heldBefore, keepHolds, takeEarlierHolds } from '../holds.js'
import type { HoldsStorage } from '../holds.js'

const storageOf = (items: Record<string, string> = {}, failing = false): HoldsStorage & { readonly items: Record<string, string> } => ({
  items,
  getItem: (name) => name in items ? items[name] ?? null : null,
  setItem: (name, value) => { if (failing) throw new Error('the storage is full'); items[name] = value }
})

describe('the page\'s word of whether the node held something', () => {
  it('is kept as the node\'s last look found it, and read as held only then', () => {
    const storage = storageOf()
    expect(heldBefore(storage)).toBe(false)
    keepHolds(storage, true)
    expect(heldBefore(storage)).toBe(true)
    keepHolds(storage, false)
    expect(heldBefore(storage)).toBe(false)
    expect(storage.items[HOLDS_KEY]).toBe('')
  })

  it('reads as not held, and keeps nothing, from a storage that throws', () => {
    expect(heldBefore({ getItem: () => { throw new Error('blocked') }, setItem: () => {} })).toBe(false)
    expect(() => { keepHolds(storageOf({}, true), true) }).not.toThrow()
  })
})

describe('taking the word an earlier version kept in the profile', () => {
  it('keeps a held word as the page\'s own and tells the page the node holds something', () => {
    const storage = storageOf()
    const told: boolean[] = []
    expect(takeEarlierHolds('{"v":1,"held":true}', storage, (now) => { told.push(now) })).toBe(true)
    expect(heldBefore(storage)).toBe(true)
    expect(told).toEqual([true])
  })

  it('takes a word that held nothing without keeping anything', () => {
    const storage = storageOf()
    const told: boolean[] = []
    expect(takeEarlierHolds('{"v":1,"held":false}', storage, (now) => { told.push(now) })).toBe(true)
    expect(storage.items).toEqual({})
    expect(told).toEqual([])
  })

  it('leaves a word the page already has: the earlier one is the older', () => {
    for (const own of ['held', '']) {
      const storage = storageOf({ [HOLDS_KEY]: own })
      const told: boolean[] = []
      expect(takeEarlierHolds('{"v":1,"held":true}', storage, (now) => { told.push(now) })).toBe(true)
      expect(storage.items[HOLDS_KEY]).toBe(own)
      expect(told).toEqual([])
    }
  })

  it('refuses what is not the offered word, and what the storage cannot keep, so the browser keeps it', () => {
    const told: boolean[] = []
    for (const text of ['', 'not json', '[]', 'null', '{"v":2,"held":true}', '{"v":1}', '{"v":1,"held":"yes"}']) {
      const storage = storageOf()
      expect(takeEarlierHolds(text, storage, (now) => { told.push(now) }), text).toBe(false)
      expect(storage.items).toEqual({})
    }
    expect(takeEarlierHolds('{"v":1,"held":true}', storageOf({}, true), (now) => { told.push(now) })).toBe(false)
    expect(takeEarlierHolds('{"v":1,"held":true}', { getItem: () => { throw new Error('blocked') }, setItem: () => {} }, (now) => { told.push(now) })).toBe(false)
    expect(told).toEqual([])
  })
})
