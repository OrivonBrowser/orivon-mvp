import { afterEach, describe, expect, it } from 'vitest'
import { ADDRESSES } from '../../../protocols/address.js'
import { checkShape, checkOwnName, offeredUrl, parseWritten } from '../own-name-rules.js'

const draft = (written: string, opens: string, name = 'My names') => ({ name, written, opens })

describe('what a person may write', () => {
  it.each(['~{name}', '{name}@{place}', 'gh:{name}', '{owner}/{repo}', '!{a}'])('takes %s', (written) => {
    expect(parseWritten(written)).toBeDefined()
  })

  it.each([
    ['{name}', 'sign'], ['ab{name}', 'sign'], ['~ {name}', 'space'], ['~name', 'placeholders'], ['~{a}~{b}~{c}', 'placeholders'],
    ['~{a}~{a}', 'placeholders'], ['~{a}{b}', 'apart'], ['~{Name}', 'format'], ['~{}', 'format'], ['~{name', 'format'],
    ['~{abcdefghijklmnopqrstu}', 'format'], ['~\u200b{name}', 'format'], [`~${'a'.repeat(100)}{name}`, 'too-long'], ['', 'required']
  ])('refuses %j as %s', (written, reason) => {
    expect(checkShape(draft(written, 'https://a.example/{name}'))).toEqual({ ok: false, field: 'written', reason })
  })

  it('folds the full-width spelling of a sign', () => {
    const check = checkShape(draft('\uff5e{name}', 'https://a.example/{name}'))
    expect(check).toMatchObject({ ok: true, value: { written: '~{name}' } })
  })
})

describe('what it may open', () => {
  it.each(['https://github.com/{name}', '{name}.eth', 'github.com/{name}', 'https://a.example/?q={name}'])('takes %s', (opens) => {
    expect(checkOwnName(draft('~{name}', opens)).ok).toBe(true)
  })

  it('takes each placeholder, in the host and the path', () => {
    expect(checkOwnName(draft('{name}@{place}', 'https://{place}/@{name}')).ok).toBe(true)
  })

  it.each([
    ['', 'required'], ['https://a.example/', 'placeholders'], ['https://a.example/{other}', 'unknown'], ['https://a.example/{name}/{', 'unknown'],
    [`https://a.example/${'x'.repeat(2048)}{name}`, 'too-long'], ['javascript:{name}', 'address'], ['data:text/html,{name}', 'address'],
    ['file:///{name}', 'address'], ['https://{name}@a.example/', 'address'], ['https://user:{name}@a.example/', 'address'], ['{name}', 'address']
  ])('refuses %j as %s', (opens, reason) => {
    expect(checkOwnName(draft('~{name}', opens))).toEqual({ ok: false, field: 'opens', reason })
  })

  it('needs a name', () => {
    expect(checkOwnName(draft('~{name}', 'https://a.example/{name}', ' '))).toEqual({ ok: false, field: 'name', reason: 'required' })
    expect(checkOwnName(draft('~{name}', 'https://a.example/{name}', 'x'.repeat(61)))).toEqual({ ok: false, field: 'name', reason: 'too-long' })
  })
})

describe('what the text is offered as', () => {
  const git = { written: '~{name}', opens: 'https://github.com/{name}' }
  const mail = { written: '{name}@{place}', opens: 'https://{place}/@{name}' }

  it('fills the address from the whole text', () => {
    expect(offeredUrl(git, '~bob')).toBe('https://github.com/bob')
    expect(offeredUrl(git, '  \uff5ebob ')).toBe('https://github.com/bob')
    expect(offeredUrl(mail, 'bob@social.example')).toBe('https://social.example/@bob')
  })

  it('takes the shortest that fits the first placeholder', () => {
    expect(offeredUrl({ written: '{a}-{b}', opens: 'https://x.example/{a}/{b}' }, 'one-two-three')).toBe('https://x.example/one/two-three')
  })

  it.each(['bob', '~', '~bob/x', '~bob?x', '~bob#x', '~bo b', 'see ~bob', `~${'a'.repeat(600)}`])('offers nothing for %j', (text) => {
    expect(offeredUrl(git, text)).toBeUndefined()
  })

  it('percent-encodes a value outside the host', () => {
    expect(offeredUrl(git, '~a@b:c%2f')).toBe('https://github.com/a%40b%3Ac%252f')
    expect(offeredUrl({ written: '~{name}', opens: 'https://a.example/?q={name}&x=1' }, '~a&b=c')).toBe('https://a.example/?q=a%26b%3Dc&x=1')
  })

  it('offers nothing for a value that would leave the path', () => {
    expect(offeredUrl(git, '~..')).toBeUndefined()
    expect(offeredUrl(git, '~.')).toBeUndefined()
    expect(offeredUrl(git, '~\ud800')).toBeUndefined()
  })

  it.each(['bob@evil.example@good.example', 'bob@a:80', 'bob@a%2eexample', 'bob@1', 'bob@a\\b', 'bob@[::1]'])('refuses the host value of %j', (text) => {
    expect(offeredUrl(mail, text)).toBeUndefined()
  })

  it('takes an internationalised host value', () => {
    expect(offeredUrl(mail, 'bob@b\u00fccher.example')).toBe('https://xn--bcher-kva.example/@bob')
  })

  it('never offers a script, data or file address, whatever is typed', () => {
    expect(offeredUrl({ written: '~{name}', opens: '{name}:x' }, '~javascript')).toBeUndefined()
  })
})

describe('an address of a scheme an integration serves', () => {
  const entry = draft('c!{id}', 'mynet://{id}/index')
  afterEach(() => { ADDRESSES.claimSchemes([]) })

  it('is taken and offered while the scheme is served, in the letters it was typed in', () => {
    expect(checkOwnName(entry)).toMatchObject({ ok: false, field: 'opens', reason: 'address' })
    ADDRESSES.claimSchemes([{ scheme: 'mynet', followsNames: false, by: { row: 'pmynet', name: 'My network' } }])
    expect(checkOwnName(entry).ok).toBe(true)
    expect(offeredUrl(entry, 'c!QmYwAPJz')).toBe('https://mynet.orivon/QmYwAPJz/index')
    ADDRESSES.claimSchemes([])
    expect(offeredUrl(entry, 'c!QmYwAPJz')).toBeUndefined()
  })
})
