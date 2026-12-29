import { describe, expect, it } from 'vitest'
import { NO_KEPT, composeKept, countPastLimit, countRepeats, countUnusableObjects, dropKept, keepsName, keepsUnreadable, scanKept, writtenList, writtenMembers } from '../kept-list.js'
import type { KeptShape } from '../kept-list.js'

interface Item { readonly id: string, readonly n: number }

const isItem = (value: unknown): value is Item => typeof value === 'object' && value !== null && typeof (value as Item).id === 'string' && typeof (value as Item).n === 'number'

const shape: KeptShape<Item> = {
  read: (value) => isItem(value) ? { id: value.id, n: value.n } : undefined,
  keyOf: (item) => item.id,
  nameOf: (value) => typeof value === 'object' && value !== null && typeof (value as { id?: unknown }).id === 'string' ? (value as { id: string }).id : undefined,
  known: new Set(['id', 'n']),
  fingerprintOf: (item) => String(item.n),
  write: (item) => JSON.stringify(item)
}

const scan = (text: string, over: Partial<KeptShape<Item>> = {}): ReturnType<typeof scanKept<Item>> => {
  const list = (JSON.parse(text) as { items: unknown[] }).items
  return scanKept({ ...shape, ...over }, writtenList(list, text, 'items'), '')
}

describe('a list that keeps what it cannot read', () => {
  it('keeps every item that is not read as written: a stray, an unreadable object, a repeat of an id', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1}, 7 ,{ "id": "a", "n": 2.0 },{"id":"b"},{"id":"c","n":3}]}')
    expect(records.map((item) => item.id)).toEqual(['a', 'c'])
    expect(layout.kept.map((each) => each.text)).toEqual(['7', '{ "id": "a", "n": 2.0 }', '{"id":"b"}'])
    expect(layout.kept.map((each) => each.position)).toEqual([1, 1, 1])
    expect(layout.kept.map((each) => each.name)).toEqual([undefined, 'a', 'b'])
    expect(keepsName(layout, 'b')).toBe(true)
    expect(keepsName(layout, 'c')).toBe(false)
  })

  it('writes the kept items back where they stood among the readable ones, after the nearest earlier one that is still there', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1},"x1",{"id":"b","n":2},"x2",{"id":"c","n":3},"x3"]}')
    const without = (id: string) => records.filter((item) => item.id !== id)
    expect(composeKept(shape, records, layout).parts).toEqual(['{"id":"a","n":1}', '"x1"', '{"id":"b","n":2}', '"x2"', '{"id":"c","n":3}', '"x3"'])
    expect(composeKept(shape, without('b'), layout).parts).toEqual(['{"id":"a","n":1}', '"x1"', '"x2"', '{"id":"c","n":3}', '"x3"'])
    expect(composeKept(shape, without('a'), layout).parts).toEqual(['"x1"', '{"id":"b","n":2}', '"x2"', '{"id":"c","n":3}', '"x3"'])
    expect(composeKept(shape, [...records, { id: 'd', n: 4 }], layout).parts.slice(-2)).toEqual(['"x3"', '{"id":"d","n":4}'])
  })

  it('keeps the keys of a readable item that it does not know for as long as it is the item they came with', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1,"more": [ 1, 2.0 ]}]}')
    expect(composeKept(shape, records, layout).parts).toEqual(['{"id":"a","n":1,"more":[ 1, 2.0 ]}'])
    expect(composeKept(shape, [{ id: 'a', n: 9 }], layout).parts).toEqual(['{"id":"a","n":9}'])
  })

  it('reads at most the limit and keeps the others as written, the first or the last in the file', () => {
    const text = '{"items":[{"id":"a","n":1},{"id":"b","n":2},{"id":"c","n":3}]}'
    const first = scan(text, { limit: { max: 2, keep: 'first' } })
    expect(first.records.map((item) => item.id)).toEqual(['a', 'b'])
    expect(first.layout.kept.map((each) => each.text)).toEqual(['{"id":"c","n":3}'])
    const last = scan(text, { limit: { max: 2, keep: 'last' } })
    expect(last.records.map((item) => item.id)).toEqual(['b', 'c'])
    expect(composeKept(shape, last.records, last.layout).parts).toEqual(['{"id":"a","n":1}', '{"id":"b","n":2}', '{"id":"c","n":3}'])
  })

  it('keeps a record the shape gives way as written with its record, wherever it stands, and reads the others', () => {
    const text = '{"items":[{"id":"a","n":1},{"id":"b","n":2},{"id":"c","n":3},{"id":"b","n":4}]}'
    const { records, layout } = scan(text, { givesWay: (item) => item.id === 'b' })
    expect(records.map((item) => item.id)).toEqual(['a', 'c'])
    expect(layout.kept.map((each) => each.text)).toEqual(['{"id":"b","n":2}', '{"id":"b","n":4}'])
    expect(layout.kept.map((each) => each.record)).toEqual([{ id: 'b', n: 2 }, { id: 'b', n: 4 }])
    expect(layout.kept.map((each) => each.repeat)).toEqual([undefined, true])
    expect(composeKept(shape, records, layout).parts).toEqual(['{"id":"a","n":1}', '{"id":"b","n":2}', '{"id":"c","n":3}', '{"id":"b","n":4}'])
  })

  it('writes a list that was never kept as the records alone', () => {
    expect(composeKept(shape, [{ id: 'a', n: 1 }], NO_KEPT).parts).toEqual(['{"id":"a","n":1}'])
  })
})

describe('a kept item this build can read', () => {
  it('is told from one it cannot: a repeat and an item past the limit carry their record, an unreadable item carries none', () => {
    const { layout } = scan('{"items":[{"id":"a","n":1},{"id":"a","n":2},{"id":"b"},{"id":"c","n":3},{"id":"d","n":4}]}', { limit: { max: 2, keep: 'first' } })
    expect(layout.kept.map((each) => each.name)).toEqual(['a', 'b', 'd'])
    expect(layout.kept.map((each) => each.record)).toEqual([{ id: 'a', n: 2 }, undefined, { id: 'd', n: 4 }])
    expect(layout.kept.map((each) => each.repeat)).toEqual([true, undefined, undefined])
    expect(countRepeats(layout)).toBe(1)
    expect(keepsName(layout, 'a')).toBe(true)
    expect(keepsUnreadable(layout, 'a')).toBe(false)
    expect(keepsUnreadable(layout, 'b')).toBe(true)
  })

  it('is taken back by dropKept, an unreadable item never is, and the text that is written no longer holds it', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1},{"id":"a","n":2},{"id":"b"},{"id":"a","n":3}]}')
    const gone = dropKept<Item>(layout, (item) => item.id === 'a')
    expect(gone.dropped).toBe(2)
    expect(gone.layout.kept.map((each) => each.text)).toEqual(['{"id":"b"}'])
    expect(composeKept(shape, records, gone.layout).parts).toEqual(['{"id":"a","n":1}', '{"id":"b"}'])
    expect(dropKept<Item>(layout, () => false)).toEqual({ layout, dropped: 0 })
    expect(dropKept<Item>(layout, () => true).layout.kept.map((each) => each.text)).toEqual(['{"id":"b"}'])
  })
})

describe('a kept item that names a key', () => {
  it('is taken back by dropKept when the caller says its name is the key, readable or not, and an item that names nothing never is', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1},{"id":"b"},{"id":"b","x":1},7,{"id":"c","n":3},{"id":"c"}]}')
    const gone = dropKept<Item>(layout, () => false, (name) => name === 'b')
    expect(gone.dropped).toBe(2)
    expect(gone.layout.kept.map((each) => each.text)).toEqual(['7', '{"id":"c"}'])
    expect(composeKept(shape, records, gone.layout).parts).toEqual(['{"id":"a","n":1}', '7', '{"id":"c","n":3}', '{"id":"c"}'])
    expect(dropKept<Item>(layout, () => false, () => true).layout.kept.map((each) => each.text)).toEqual(['7'])
    expect(dropKept<Item>(layout, () => false)).toEqual({ layout, dropped: 0 })
  })
})

describe('what the kept items of a list are', () => {
  it('counts an unreadable object apart from a stray value, a repeat of a key and a readable item past the limit', () => {
    const { layout } = scan('{"items":[{"id":"a","n":1},null,7,"x",[1],{"id":"b"},{"id":"a","n":2},{"id":"c","n":3},{"id":"d","n":4}]}', { limit: { max: 2, keep: 'first' } })
    expect(layout.kept).toHaveLength(7)
    expect(countUnusableObjects(layout)).toBe(1)
    expect(countRepeats(layout)).toBe(1)
    expect(countPastLimit(layout)).toBe(1)
  })

  it('counts nothing for a list that kept nothing', () => {
    expect(countUnusableObjects(NO_KEPT)).toBe(0)
    expect(countPastLimit(NO_KEPT)).toBe(0)
  })
})

describe('a key that a list holds more than once', () => {
  const text = '{"items":[{"id":"a","n":1},{"id":"a","n":2},{"id":"b","n":3},{"id":"a","n":4}]}'

  it('is read from its first item when the list keeps the first, and from its last when it keeps the last, as the limit does', () => {
    expect(scan(text).records).toEqual([{ id: 'a', n: 1 }, { id: 'b', n: 3 }])
    const last = scan(text, { limit: { max: 10, keep: 'last' } })
    expect(last.records).toEqual([{ id: 'b', n: 3 }, { id: 'a', n: 4 }])
    expect(last.layout.kept.map((each) => each.record)).toEqual([{ id: 'a', n: 1 }, { id: 'a', n: 2 }])
    expect(last.layout.kept.every((each) => each.repeat === true)).toBe(true)
  })

  it('does not bring an older item back when the limit is reached: the newest is the one read', () => {
    const { records, layout } = scan('{"items":[{"id":"a","n":1},{"id":"a","n":2},{"id":"b","n":3},{"id":"a","n":4},{"id":"c","n":5}]}', { limit: { max: 2, keep: 'last' } })
    expect(records).toEqual([{ id: 'a', n: 4 }, { id: 'c', n: 5 }])
    expect(layout.kept.map((each) => each.record)).toEqual([{ id: 'a', n: 1 }, { id: 'a', n: 2 }, { id: 'b', n: 3 }])
  })
})

describe('the members of an object', () => {
  it('are read in file order, as written, with a key repeated keeping its last', () => {
    const text = '{"version":1,"pins":{ "z\\"q":{"a":1.0}, "b": [ 1 ], "z\\"q" : 2, "\\u00e9": "x" }}'
    const members = writtenMembers(text, 'pins')
    expect(members?.map((member) => member.value)).toEqual([['b', [1]], ['z"q', 2], ['é', 'x']])
    expect(members?.map((member) => member.text)).toEqual(['"b":[ 1 ]', '"z\\"q":2', '"\\u00e9":"x"'])
  })

  it('are kept as written by a list of members, and a member repeated is not kept twice', () => {
    const text = '{"pins":{"a":{"x":1},"b":5, "c":{"x":2}}}'
    const pinned: KeptShape<[string, unknown]> = {
      read: (value) => typeof (value as [string, unknown])[1] === 'object' ? value as [string, unknown] : undefined,
      keyOf: ([key]) => key,
      write: ([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`
    }
    const { records, layout } = scanKept(pinned, writtenMembers(text, 'pins') ?? [], '')
    expect(layout.kept.map((each) => each.text)).toEqual(['"b":5'])
    expect(composeKept(pinned, records.slice(1), layout).parts).toEqual(['"b":5', '"c":{"x":2}'])
  })

  it('are undefined when the file has no such object', () => {
    expect(writtenMembers('{"pins":[]}', 'pins')).toBeUndefined()
    expect(writtenMembers('{}', 'pins')).toBeUndefined()
  })
})
