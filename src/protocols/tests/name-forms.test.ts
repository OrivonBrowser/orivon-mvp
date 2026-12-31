import { describe, expect, it } from 'vitest'
import { NameForms, areSignPlaces, isNameSign } from '../name-forms.js'
import type { LiveNameForm } from '../name-forms.js'

const AT: LiveNameForm = { namespace: '.example', sign: '@', places: ['before', 'between'], row: 'at', by: 'At names' }
const withForms = (...forms: readonly LiveNameForm[]): NameForms => { const table = new NameForms(); table.set(forms); return table }
const at = withForms(AT)
const hostOf = (table: NameForms, text: string): string | undefined => table.read(text)[0]?.host

describe('a written name and its host', () => {
  it.each([
    ['@place', 'place.example'],
    ['alice@place', 'alice--place.example'],
    ['ab@cd', 'ab--cd.example'],
    ['sub.alice@place', 'sub.alice--place.example'],
    ['a-b@c-d', 'a-b--c-d.example'],
    ['@xn--mnchen-3ya', 'xn--mnchen-3ya.example'],
    ['alice@xn--mnchen-3ya', 'alice--xn--mnchen-3ya.example'],
    ['xn--mnchen-3ya@place', 'x--xn--mnchen-3ya--place.example'],
    ['xn--mnchen-3ya@xn--mnchen-3ya', 'x--xn--mnchen-3ya--xn--mnchen-3ya.example'],
    ['x@xn--mnchen-3ya', 'x--xn--mnchen-3ya.example'],
    ['x@y', 'x--y.example']
  ])('%s is %s, both ways, and a URL keeps it', (name, host) => {
    expect(hostOf(at, name)).toBe(host)
    const written = at.writtenOf(host)
    expect(`${written?.before ?? ''}${written?.name ?? ''}`).toBe(name)
    expect(new URL(`http://${host}/`).hostname).toBe(host)
  })

  it('reads capitals, full-width characters and other scripts as the one name they spell', () => {
    expect(hostOf(at, 'Alice@Place')).toBe('alice--place.example')
    expect(hostOf(at, 'alice\uff20place')).toBe('alice--place.example')
    expect(hostOf(at, 'alice@m\u00fcnchen')).toBe('alice--xn--mnchen-3ya.example')
  })

  it.each(['', '@', 'alice@', 'alice', 'bob@gmail.com', 'a@b@c', 'alice@bit coin', 'alice@place:8080', 'al--ice@place', '-a@b', 'a-@b', 'a..b@c', '.a@b', 'xn@b', 'a@xn', 'a@xn--', 'a_b@c', 'http://alice@place/', `${'a'.repeat(40)}@${'b'.repeat(40)}`])('%j is no name', (text) => {
    expect(at.read(text)).toEqual([])
  })

  it.each(['alice.place.example', 'a--b--c.example', 'a.place.example', 'xn--.example', 'example', 'alice--place.other', '--b.example', 'x--xn--mnchen-3ya--b--c.example'])('%s stands for no name', (host) => {
    expect(at.writtenOf(host)).toBeUndefined()
    expect(at.holds(host)).toBe(false)
  })

  it('no two names share a host', () => {
    const labels = ['x', 'xn', 'a', 'a-b', 'xn--mnchen-3ya', 'xn--a']
    const hosts = new Map<string, string>()
    for (const left of ['', ...labels]) {
      for (const right of labels) {
        const host = hostOf(at, `${left}@${right}`)
        if (host === undefined) continue
        expect(hosts.get(host), host).toBeUndefined()
        hosts.set(host, `${left}@${right}`)
      }
    }
    expect(hosts.size).toBeGreaterThan(15)
  })

  it('keeps the path, the query and the fragment apart', () => {
    expect(at.read('alice@place/a?b#c')[0]).toMatchObject({ name: 'alice@place', rest: '/a?b#c' })
    expect(at.read('@place?x')[0]).toMatchObject({ host: 'place.example', rest: '?x' })
  })
})

describe('any sign', () => {
  it.each([['#', '#tag', 'tag.n'], ['~', '~bob', 'bob.n'], ['$$', '$$bob', 'bob.n'], ['\u{1f98a}', '\u{1f98a}bob', 'bob.n']])('%s before a name', (sign, name, host) => {
    const table = withForms({ ...AT, namespace: '.n', sign, places: ['before'] })
    expect(hostOf(table, name)).toBe(host)
    expect(table.writtenOf(host)?.name).toBe(name)
    expect(table.read(`a${name}`)).toEqual([])
  })

  it('a sign after a name', () => {
    const table = withForms({ ...AT, sign: '!', places: ['after'] })
    expect(hostOf(table, 'bob!')).toBe('bob.example')
    expect(table.writtenOf('bob.example')?.name).toBe('bob!')
    expect(table.read('!bob')).toEqual([])
  })

  it('a fragment after a name whose sign is the fragment\'s own character', () => {
    const table = withForms({ ...AT, sign: '#', places: ['before', 'between'] })
    expect(table.read('bob#block#top')[0]).toMatchObject({ host: 'bob--block.example', rest: '#top' })
  })

  it('takes a sign no address uses and no word holds', () => {
    for (const sign of ['@', '#', '~', '$', '+', '$$', '\u{1f98a}']) expect(isNameSign(sign), sign).toBe(true)
    for (const sign of ['', 'a', '1', ' ', '.', '-', '/', '\\', '?', '%', ':', '::', '@a', '@@@@@', '\u200b', '\u202e', '\uff20', '\n']) expect(isNameSign(sign), JSON.stringify(sign)).toBe(false)
  })

  it('takes one place or two that never share a host', () => {
    expect(areSignPlaces(['before'])).toBe(true)
    expect(areSignPlaces(['before', 'between'])).toBe(true)
    expect(areSignPlaces([])).toBe(false)
    expect(areSignPlaces(['before', 'before'])).toBe(false)
    expect(areSignPlaces(['before', 'after'])).toBe(false)
  })
})

describe('the table', () => {
  const OTHER: LiveNameForm = { ...AT, namespace: '.other', row: 'other', by: 'Other names' }

  it('offers a text with every form it fits, and shows as written only the names of the first form of a sign', () => {
    const table = withForms(AT, OTHER)
    expect(table.read('alice@place').map(({ form, host }) => [form.by, host])).toEqual([['At names', 'alice--place.example'], ['Other names', 'alice--place.other']])
    expect(table.writtenOf('alice--place.example')?.name).toBe('alice@place')
    expect(table.writtenOf('alice--place.other')).toBeUndefined()
    expect(table.holds('alice--place.other')).toBe(true)
  })

  it('keeps one form a namespace and leaves out one that breaks the rules', () => {
    expect(withForms(AT, { ...AT, sign: '#' }, { ...OTHER, sign: 'a' }, { ...OTHER, places: [] }, { ...OTHER, namespace: '*' }).all()).toEqual([AT])
  })

  it('asks a server for the written name, when a header can hold it', () => {
    expect(at.askedAs('sub.alice--place.example')).toBe('sub.alice@place')
    expect(at.askedAs('vitalik.eth')).toBeUndefined()
    expect(withForms({ ...AT, sign: '\u{1f98a}', places: ['before'] }).askedAs('bob.example')).toBeUndefined()
  })

  it('names a host in a sentence as it is written, and leaves addresses and other hosts', () => {
    expect(at.inWords('No record was found for alice--place.example: a resolver answered nothing.')).toBe('No record was found for alice@place: a resolver answered nothing.')
    expect(at.inWords('alice--place.example, then sub.alice--place.example.')).toBe('alice@place, then sub.alice@place.')
    for (const text of ['https://alice--place.example/x', 'vitalik.eth points nowhere', 'alice--place.example.com', 'x@alice--place.example', 'alice--place.example/x']) expect(at.inWords(text)).toBe(text)
    expect(new NameForms().inWords('alice--place.example')).toBe('alice--place.example')
  })

  it('says what a stored address holds for the start of a name', () => {
    expect(at.storedStart('alice@bit')).toBe('alice--bit')
    expect(at.storedStart('alice@')).toBe('alice--')
    expect(at.storedStart('@bit')).toBe('bit')
    expect(at.storedStart('@')).toBeUndefined()
    expect(at.storedStart('alice')).toBeUndefined()
  })
})
