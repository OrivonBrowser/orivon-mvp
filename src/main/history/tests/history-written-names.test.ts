import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'
import { faviconHost } from '../favicon-host.js'
import { historyDomain } from '../history-domain.js'
import { SqliteHistoryStore } from '../sqlite-history-store.js'

beforeEach(() => { NAME_FORMS.set([{ namespace: '.example', sign: '@', places: ['before', 'between'], row: 'r', by: 'Places' }]) })
afterEach(() => { NAME_FORMS.set([]) })

describe('the history of a written name', () => {
  it('keys the icon by the host, not by what follows the sign', () => {
    expect(faviconHost('alice@place/x')).toBe('alice--place.example')
    expect(faviconHost('@place')).toBe('place.example')
    expect(faviconHost('vitalik.eth/blog')).toBe('vitalik.eth')
  })

  it('finds its pages by the written start, in every listing and suggestion', () => {
    const store = new SqliteHistoryStore(':memory:')
    store.record('http://alice--place.example/', 'Home', 1)
    store.record('https://other.test/', 'Other', 2)
    const urls = (entries: ReadonlyArray<{ url: string }>): string[] => entries.map((entry) => entry.url)
    const only = ['http://alice--place.example/']
    expect(urls(store.list({ search: 'alice@pl' }))).toEqual(only)
    expect(urls(store.listOrdered({ search: 'alice@pl', order: 'title' }))).toEqual(only)
    expect(urls(store.suggest('alice@pl', 5))).toEqual(only)
    expect(urls(store.list({ search: 'Other' }))).toEqual(['https://other.test/'])
  })

  it('never takes the word after a sign for a word of another address', () => {
    const store = new SqliteHistoryStore(':memory:')
    store.record('http://alice--place.example/', 'Home', 1)
    store.record('http://place.example/', 'The place', 2)
    store.record('https://marketplace.test/', 'Market', 3)
    store.record('https://video.test/@place', 'A handle', 4)
    const found = (entries: ReadonlyArray<{ url: string }>): string[] => entries.map((entry) => entry.url).sort()
    const wanted = ['http://alice--place.example/', 'http://place.example/', 'https://video.test/@place']
    expect(found(store.list({ search: '@place' }))).toEqual(wanted)
    expect(found(store.listOrdered({ search: '@place', order: 'title' }))).toEqual(wanted)
    expect(found(store.suggest('@place', 9))).toEqual(wanted)
  })

  it('sends the History page the written name beside the URL it opens', async () => {
    const store = new SqliteHistoryStore(':memory:')
    store.record('http://alice--place.example/', 'Home', 1)
    const answer = await historyDomain(Object.assign(store, { status: () => ({}) }) as never).handle({ type: 'list' }, {} as never)
    expect(answer).toMatchObject({ entries: [{ url: 'http://alice--place.example/', shown: 'alice@place' }] })
  })
})
