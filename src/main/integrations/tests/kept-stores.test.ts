import { afterEach, describe, expect, it } from 'vitest'
import { setProblemNoter } from '../../diagnostics/problem-hook.js'
import type { NewProblem } from '../../diagnostics/problem-notes.js'
import { scanKept, writtenList, writtenMembers } from '../kept-list.js'
import type { KeptLayout, KeptShape } from '../kept-list.js'
import { addCounts, composeReplacing, countKept, fileText, keepsNamed, noteStore, prefixed, unreadMembersOf, valueOfMember, withExtras, withoutNamed, withoutRepeats, writtenElements } from '../kept-stores.js'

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

describe('what a forget of a key takes out of a layout', () => {
  const layout: KeptLayout = {
    kept: [{ text: '5', name: undefined, position: 0 }, { text: '"https://a.eth":[]', name: 'https://a.eth', position: 0 }, { text: '"https://a.eth":[1]', name: 'https://a.eth', position: 1 }, { text: '"not a site":1', name: 'not a site', position: 1 }],
    order: ['https://b.eth'],
    carried: new Map([['https://a.eth', { fingerprint: 'x', members: '"k":1' }], ['https://b.eth', { fingerprint: 'y', members: '"k":2' }]]),
    top: '"later":1'
  }

  it('takes out the kept items that name the key and the keys carried for it, and keeps the others and the members of the file', () => {
    const after = withoutNamed(layout, (name) => name === 'https://a.eth')
    expect(after.kept.map((each) => each.text)).toEqual(['5', '"not a site":1'])
    expect([...after.carried.keys()]).toEqual(['https://b.eth'])
    expect(after.top).toBe('"later":1')
    expect(after.order).toEqual(['https://b.eth'])
  })

  it('takes out every item that names a key a test takes, and leaves one that names no such key', () => {
    const after = withoutNamed(layout, (name) => name.startsWith('https://'))
    expect(after.kept.map((each) => each.text)).toEqual(['5', '"not a site":1'])
    expect(keepsNamed(layout, (name) => name.startsWith('https://'))).toBe(true)
    expect(keepsNamed(after, (name) => name.startsWith('https://'))).toBe(false)
  })

  it('is the same layout when nothing names the key', () => {
    expect(withoutNamed(layout, (name) => name === 'https://never.eth')).toBe(layout)
  })
})

describe('the name a store logs under', () => {
  it('replaces the prefix the files of the integrations stores give, and puts the name before a line that has none', () => {
    const lines: string[] = []
    const log = prefixed((line) => { lines.push(line) }, 'load-choices')
    log('[integrations] /x/load-choices.json is not usable; a copy is kept beside it')
    log('some other line')
    log('[load-choices] already named')
    expect(lines).toEqual(['[load-choices] /x/load-choices.json is not usable; a copy is kept beside it', '[load-choices] some other line', '[load-choices] already named'])
  })
})

describe('what a report is told of a store', () => {
  const noted: NewProblem[] = []
  setProblemNoter((problem) => { noted.push(problem); return 'note' })
  afterEach(() => { noted.length = 0 })
  const words = { area: 'some-store', what: 'The things' }

  it('is a count of the entries kept, in the singular and the plural, in fixed words', () => {
    noteStore(words, undefined, 1, 'things.json')
    noteStore(words, undefined, 3, 'things.json')
    expect(noted.map((each) => each.summary)).toEqual(['The things: 1 entry is kept as the file has it, because this build cannot read it.', 'The things: 3 entries are kept as the file has them, because this build cannot read them.'])
    expect(noted.every((each) => each.area === 'some-store' && each.code === 'kept-records' && each.detail === 'things.json')).toBe(true)
  })

  it('is that the file was set aside, or is left as it is, by what was wrong with it and whether a copy was made', () => {
    noteStore(words, { kind: 'unreadable', kept: true, cause: 'not-json' }, 0, 'things.json')
    noteStore(words, { kind: 'unreadable', kept: false, cause: 'not-json' }, 0, 'things.json')
    noteStore(words, { kind: 'unreadable', kept: true, cause: 'form' }, 0, 'things.json')
    noteStore(words, { kind: 'unreadable', kept: false, cause: 'unread' }, 0, 'things.json')
    noteStore(words, { kind: 'unreadable', kept: false, cause: 'too-large' }, 0, 'things.json')
    expect(noted.map((each) => each.code)).toEqual(['set-aside', 'blocked', 'blocked', 'blocked', 'blocked'])
    expect(noted.map((each) => each.summary)).toEqual([
      'The things: the file is not JSON; a copy was kept beside it and a new file is started.',
      'The things: the file is not JSON; no copy could be kept, and the file is left as it is, so nothing is saved in it.',
      'The things: the file is of a version or a form this build does not read, which a newer version of Orivon may have written; a copy was kept beside it, and the file is left as it is, so nothing is saved in it.',
      'The things: the file could not be read, which a restart may mend; no copy could be kept, and the file is left as it is, so nothing is saved in it.',
      'The things: the file is too large to read; no copy could be kept, and the file is left as it is, so nothing is saved in it.'
    ])
  })

  it('tells an entry this build cannot read from one it can but that is past the room, or repeats another', () => {
    noteStore(words, undefined, { unread: 2, over: 1 }, 'things.json')
    expect(noted.map((each) => [each.code, each.summary])).toEqual([
      ['kept-records', 'The things: 2 entries are kept as the file has them, because this build cannot read them.'],
      ['kept-over', 'The things: 1 entry is kept as the file has it, because it is past the room the store has or repeats another.']
    ])
  })

  it('counts the items of a layout by whether this build can read them', () => {
    const { layout } = scanKept({ ...texts, limit: { max: 1, keep: 'last' } }, withoutRepeats(texts, writtenList(['a', 7, 'b'], '{"l":["a",7,"b"]}', 'l')), '')
    expect(countKept(layout)).toEqual({ unread: 1, over: 1 })
    expect(addCounts({ unread: 1, over: 2 }, { unread: 3, over: 0 })).toEqual({ unread: 4, over: 2 })
  })

  it('is nothing when the file is whole, absent, or holds nothing kept', () => {
    noteStore(words, { kind: 'absent' }, 0, 'things.json')
    noteStore(words, undefined, 0, 'things.json')
    expect(noted).toEqual([])
  })
})
