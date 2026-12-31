import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'
import { connectionOf } from '../connection.js'
import { addNode, emptyTree, searchUrls } from '../bookmark-tree.js'
import { hostOf } from '../../side-panel/panel-types.js'
import { toBarItem } from '../../shell/bookmarks-bar/bar-items.js'
import { searchRows } from '../../tab-search/tab-search-model.js'
import { shownField, writtenAddress, writtenParts } from '../written-address.js'

vi.mock('../../dev/eth-resolver.js', () => ({ isDevEthName: () => false }))
vi.mock('../../route/outside-dns.js', () => ({ isNameOutsideDns: () => false }))
const { shownNameUrl, typedAddress } = await import('../typed-address.js')

const form = (namespace: string) => ({ namespace, sign: '@', places: ['before', 'between'] as const, row: namespace, by: namespace })
beforeEach(() => { NAME_FORMS.set([form('.example'), form('.other')]) })
afterEach(() => { NAME_FORMS.set([]) })
const search = (q: string): string => `https://s.test/?q=${encodeURIComponent(q)}`
const PAGE = 'https://alice--place.example/old'

describe('writtenAddress', () => {
  it('reads a stored address of a name back as the name, over either scheme', () => {
    expect(writtenAddress('http://alice--place.example/x?a=1')).toBe('alice@place/x?a=1')
    expect(writtenAddress('https://place.example/')).toBe('@place')
    expect(shownField('http://place.example/')).toEqual({ shown: '@place' })
  })

  it.each(['https://example.com/', 'http://alice--place.other/', 'http://place.example:8080/', 'ipfs://place.example/', 'not a url'])('leaves %j as it is', (url) => {
    expect(writtenAddress(url)).toBeUndefined()
    expect(shownField(url)).toEqual({})
  })

  it('splits a shown name for the bar, and never an address', () => {
    expect(writtenParts('sub.alice@place/x')).toEqual({ before: 'sub.', name: 'alice@place' })
    expect(writtenParts('https://example.com/@x')).toBeUndefined()
    expect(writtenParts('vitalik.eth/@x')).toBeUndefined()
  })
})

describe('Enter on the name the tab shows', () => {
  it('opens it with any path, over http whatever the page came over', () => {
    expect(shownNameUrl('alice@place', PAGE)).toBe('http://alice--place.example/')
    expect(shownNameUrl('Alice@Place/a?b#c', 'http://alice--place.example/')).toBe('http://alice--place.example/a?b#c')
    expect(typedAddress('alice@place/a', search, undefined, PAGE)).toEqual({ kind: 'url', url: 'http://alice--place.example/a' })
  })

  it.each([
    ['another name', 'bob@place', PAGE],
    ['another page', 'alice@place', 'https://example.com/'],
    ['a form whose names are not shown written', 'alice@place', 'http://alice--place.other/'],
    ['no page', 'alice@place', undefined],
    ['a blank page', 'alice@place', 'about:blank']
  ])('does not for %s', (_case, raw, page) => {
    expect(shownNameUrl(raw, page)).toBeUndefined()
  })

  it('opens a long address of the page, and never hands it to the search', () => {
    const typed = `alice@place/cb?state=${'s'.repeat(5000)}`
    expect(typedAddress(typed, search, undefined, PAGE)).toEqual({ kind: 'url', url: typed.replace('alice@place', 'http://alice--place.example') })
    expect(writtenParts(`accounts.google.com@place/${'a'.repeat(5000)}`)).toEqual({ before: 'accounts.google.', name: 'com@place' })
  })

  it('searches when the caller has no page', () => {
    expect(typedAddress('alice@place', search)).toEqual({ kind: 'search', url: search('alice@place') })
  })
})

describe('the connection of a written name', () => {
  const input = { url: 'http://alice--place.example/', displayUrl: 'alice@place', appTab: false, internal: false, served: true, named: true }
  it('is not secure over http and claims nothing where the verifier serves it over https', () => {
    expect(connectionOf(input)).toBe('insecure')
    expect(connectionOf({ ...input, url: 'https://alice--place.example/' })).toBe('none')
    expect(connectionOf({ ...input, failed: true })).toBe('none')
    expect(connectionOf({ ...input, named: false })).toBe('none')
  })
})

describe('a search of the bookmarks', () => {
  it('finds the page of a written name by the start of the name', () => {
    const added = addNode(emptyTree(), { kind: 'url', title: 'T', url: 'http://alice--place.example/', added: 0 }, 'bar', undefined, () => 'a1')
    expect(added).not.toBeNull()
    expect(searchUrls(added?.tree ?? emptyTree(), 'alice@pl', 5).map((node) => node.title)).toEqual(['T'])
  })
})

describe('the lists that show a kept page', () => {
  it('give a written name beside the URL, or in its place where the URL is only shown', () => {
    const node = { id: 'a', parent: 'bar', kind: 'url' as const, title: '', url: 'http://alice--place.example/x', added: 0 }
    expect(toBarItem(node)).toMatchObject({ url: node.url, shown: 'alice@place/x' })
    expect(hostOf(node.url)).toBe('alice@place')
    const closed = { kind: 'tab' as const, id: 1, at: 0, tab: { url: node.url, title: '' } }
    const [row] = searchRows({ windows: [], closed: [closed] as never, lastActive: new Map() })
    expect(row).toMatchObject({ host: 'alice@place/x' })
  })
})
