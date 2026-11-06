import { describe, expect, it } from 'vitest'
import { scanKept, writtenList, writtenMembers } from '../kept-list.js'
import type { KeptShape } from '../kept-list.js'
import { composeReplacing, fileText, unreadMembersOf, valueOfMember, withExtras, withoutRepeats, writtenElements } from '../kept-stores.js'

const texts: KeptShape<string> = {
  read: (value) => typeof value === 'string' ? value : undefined,
  keyOf: (text) => text,
  write: (text) => JSON.stringify(text)
}

type Member = readonly [key: string, value: string]
const members: KeptShape<Member> = {
  read: (value) => Array.isArray(value) && typeof value[0] === 'string' && typeof value[1] === 'string' ? [value[0], value[1]] : undefined,
  keyOf: ([key]) => key,
  nameOf: (value) => Array.isArray(value) && typeof value[0] === 'string' ? value[0] : undefined,
  write: ([key, value]) => `${JSON.stringify(key)}:${JSON.stringify(value)}`
}

describe('a list nested in a member', () => {
  it('has the text of each element as the file wrote it, found through the text of the member that holds the list', () => {
    const [member] = writtenMembers('{"o":{"x": [ 1.0, "two" ,{"k":  3} ]}}', 'o') ?? []
    const nested = valueOfMember(member?.text)
    expect(nested).toBe('[ 1.0, "two" ,{"k":  3} ]')
    expect(writtenElements([1, 'two', { k: 3 }], nested).map((each) => each.text)).toEqual(['1.0', '"two"', '{"k":  3}'])
  })

  it('has no text for an element when the list cannot be matched to its text', () => {
    expect(writtenElements([1, 2], undefined).map((each) => each.text)).toEqual([undefined, undefined])
    expect(writtenElements([1, 2], '[1]').map((each) => each.text)).toEqual([undefined, undefined])
    expect(valueOfMember(undefined)).toBeUndefined()
  })
})

describe('a repeat in a set', () => {
  it('is left out, so that it is not kept as a record of its own, while an item that is not read stays', () => {
    const items = withoutRepeats(texts, writtenList(['a', 7, 'a', 'b', 'a'], '{"l":["a",7,"a","b","a"]}', 'l'))
    const { records, layout } = scanKept(texts, items, '')
    expect(records).toEqual(['a', 'b'])
    expect(layout.kept.map((each) => each.text)).toEqual(['7'])
  })
})

describe('a member replaced by a record of the same key', () => {
  const scanned = (): ReturnType<typeof scanKept<Member>> => scanKept(members, writtenMembers('{"o":{"a":"1","b":5,"c":"3"}}', 'o') ?? [], '')

  it('is kept while the store holds no record for that key, in its place', () => {
    const { records, layout } = scanned()
    expect(records).toEqual([['a', '1'], ['c', '3']])
    expect(composeReplacing(members, records, layout).parts).toEqual(['"a":"1"', '"b":5', '"c":"3"'])
    expect(composeReplacing(members, [['a', '1']], layout).parts).toEqual(['"a":"1"', '"b":5'])
  })

  it('is not written once the store writes a record for its key, which answers what it held', () => {
    const { layout } = scanned()
    expect(composeReplacing(members, [['a', '1'], ['b', 'new'], ['c', '3']], layout).parts).toEqual(['"a":"1"', '"b":"new"', '"c":"3"'])
    expect(composeReplacing(members, [['b', 'new']], layout).parts).toEqual(['"b":"new"'])
  })
})

describe('the members of a record this build cannot read', () => {
  const text = '{ "from": 5, "mode": [1.0], "crossCheck": true, "from": 6 }'
  const known: ReadonlySet<string> = new Set(['from', 'crossCheck'])

  it('are the keys it does not know, and the known keys whose value it cannot read, each as written and the last of a repeated key', () => {
    expect([...unreadMembersOf(text, JSON.parse(text), known)]).toEqual([['mode', '"mode":[1.0]']])
    expect([...unreadMembersOf(text, JSON.parse(text), known, new Set(['from']))]).toEqual([['from', '"from":6'], ['mode', '"mode":[1.0]']])
  })

  it('are taken from the parsed value when the text cannot be had', () => {
    expect([...unreadMembersOf(undefined, { from: 1, mode: [1] }, known)]).toEqual([['mode', '"mode":[1]']])
    expect([...unreadMembersOf(undefined, 5, known)]).toEqual([])
  })

  it('are put into the record as written, in an empty one as well', () => {
    expect(withExtras('{"a":1}', '"mode":2')).toBe('{"a":1,"mode":2}')
    expect(withExtras('{}', '"mode":2')).toBe('{"mode":2}')
    expect(withExtras('{"a":1}', '')).toBe('{"a":1}')
  })
})

describe('the text of a file', () => {
  it('holds its members, then the members of the file this build does not know', () => {
    expect(fileText(['"version":1', '"list":[]'], '')).toBe('{"version":1,"list":[]}')
    expect(fileText(['"version":1'], '"future":{"a":1.0}')).toBe('{"version":1,"future":{"a":1.0}}')
  })
})
