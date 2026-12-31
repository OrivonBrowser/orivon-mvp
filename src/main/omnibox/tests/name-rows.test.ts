import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { NAME_FORMS } from '../../../protocols/name-forms.js'
import { formOffers } from '../form-offers.js'
import { OmniboxService } from '../omnibox-service.js'
import { dedupeKey, placeLate, rank } from '../suggest.js'
import type { SuggestionRow } from '../suggest.js'
import { SUGGEST_SOURCES } from '../suggest-sources.js'
import type { SuggestContext, SuggestTab } from '../suggest-sources.js'
import type { HistorySuggestion } from '../../history/history-store.js'

const form = (namespace: string, by: string) => ({ namespace, sign: '@', places: ['before', 'between'] as const, row: `row${namespace}`, by })
beforeEach(() => { NAME_FORMS.set([form('.example', 'Places'), form('.other', 'Others')]) })
afterEach(() => { NAME_FORMS.set([]) })

const NOW = 1_700_000_000_000
const URL_OF_NAME = 'http://alice--place.example/'
const visited = (url: string, title = 'A page'): HistorySuggestion => ({ url, title, visitCount: 5, typedCount: 2, lastVisit: NOW })
const context = (more: Partial<SuggestContext> = {}): SuggestContext => ({ now: NOW, isPrivate: false, history: { suggest: () => [] }, bookmarks: () => [], tabs: () => [], nameOffers: formOffers, ...more })
const rowsFor = (text: string, ctx: SuggestContext): SuggestionRow[] => SUGGEST_SOURCES.flatMap((source) => source(text, ctx))
const search: SuggestionRow = { kind: 'search', title: 'alice@place', address: '', url: 'https://search.test/?q=a', match: [] }
const row = (kind: SuggestionRow['kind'], url: string, more: Partial<SuggestionRow> = {}): SuggestionRow => ({ kind, title: url, address: url, url, match: [], ...more })

describe('the offers of the resolvers', () => {
  it('offers the name once for each form the text fits, with its path, opened over http', () => {
    expect(formOffers('alice@place/x?q=1')).toEqual([
      { title: 'alice@place/x?q=1', url: 'http://alice--place.example/x?q=1', by: 'Places', icon: null },
      { title: 'alice@place/x?q=1', url: 'http://alice--place.other/x?q=1', by: 'Others', icon: null }
    ])
    expect(formOffers('@place')[0]?.url).toBe('http://place.example/')
    expect(formOffers('just words')).toEqual([])
  })
})

describe('rows that offer a name', () => {
  it('says who opens it', () => {
    expect(rowsFor('alice@place', context())).toContainEqual({ kind: 'name', title: 'alice@place', address: '', url: URL_OF_NAME, favicon: null, meta: 'Open with Places', match: [] })
  })

  it('offers at most three', () => {
    NAME_FORMS.set(['.a', '.b', '.c', '.d'].map((namespace) => form(namespace, namespace)))
    expect(rowsFor('alice@place', context()).filter((r) => r.kind === 'name')).toHaveLength(3)
  })

  it('stands right after the first row, before the tabs, and never leads or finishes the text', () => {
    const tab: SuggestTab = { id: 't', url: 'https://alice.test/', title: 'alice@place notes', displayUrl: 'https://alice.test/', favicon: null, current: false, blank: false }
    const ranked = rank({ text: 'alice@place', verbatim: search, autocomplete: true, rows: rowsFor('alice@place', context({ tabs: () => [tab] })) })
    expect(ranked.rows.map((r) => r.kind)).toEqual(['search', 'name', 'name', 'tab'])
    expect(ranked.completion).toBeNull()
  })

  it('is not offered without a first row', () => {
    expect(rank({ text: 'alice@place', verbatim: null, autocomplete: false, rows: rowsFor('alice@place', context()) }).rows).toEqual([])
  })

  it('is left out when the first row already opens that page', () => {
    const go = row('verbatim', URL_OF_NAME)
    const ranked = rank({ text: 'alice@place', verbatim: go, autocomplete: false, rows: [row('name', URL_OF_NAME)] })
    expect(ranked.rows).toEqual([go])
  })

  it('wins over the history and bookmark rows of the same page, under either scheme, and leaves the tab its row', () => {
    const rows = [row('history', 'https://alice--place.example/'), row('bookmark', URL_OF_NAME), row('tab', URL_OF_NAME, { tabId: 't' }), row('name', URL_OF_NAME)]
    expect(rank({ text: 'alice@place', verbatim: search, autocomplete: false, rows }).rows.map((r) => r.kind)).toEqual(['search', 'name', 'tab'])
  })

  it('keeps late rows behind the offers', () => {
    const rows = [search, row('name', URL_OF_NAME), row('name', 'http://a.other/'), row('history', 'https://h.test/')]
    const placed = placeLate(rows, [row('search', 'https://late.test/')], 0)
    expect(placed.map((r) => dedupeKey(r.url ?? ''))[3]).toBe('late.test')
  })

  it('fills the field with the name and opens the URL', () => {
    const service = new OmniboxService({ context: () => context(), verbatim: () => search, autocomplete: () => false, resolve: () => null, faviconsFor: () => ({}), onLate: () => {}, lateSources: [] })
    const { seq } = service.query('alice@place', true)
    expect(service.snapshot().selected).toBe(0)
    expect(service.select(1, seq)).toMatchObject({ selected: 1, fill: 'alice@place' })
    expect(service.pick(1, 'current', seq)).toEqual({ type: 'go', disposition: 'current', target: URL_OF_NAME, markTyped: null })
  })
})

describe('pages visited under a written name', () => {
  const asked = (text: string, url = URL_OF_NAME): SuggestionRow | undefined => rowsFor(text, context({ history: { suggest: () => [visited(url)] }, nameOffers: () => [] }))[0]

  it('shows the written name, finds it by the written start and never finishes with it', () => {
    expect(asked('alice@pl')).toMatchObject({ kind: 'history', address: 'alice@place', url: URL_OF_NAME, completable: false })
    expect(rank({ text: 'alice@pl', verbatim: search, autocomplete: true, rows: [asked('alice@pl') as SuggestionRow] }).completion).toBeNull()
  })

  it('still finds it by its URL', () => {
    expect(asked('alice--place.example')).toMatchObject({ address: 'alice@place' })
  })

  it('does the same for a bookmark', () => {
    const [bookmark] = rowsFor('alice@pl', context({ bookmarks: () => [{ url: URL_OF_NAME, title: 'B', favicon: null }], nameOffers: () => [] }))
    expect(bookmark).toMatchObject({ address: 'alice@place', completable: false })
  })

  it('keeps the URL on an open tab, shown as written', () => {
    const tab: SuggestTab = { id: 't', url: `${URL_OF_NAME}x`, title: 'Open', displayUrl: 'alice@place/x', favicon: null, current: false, blank: false }
    expect(rowsFor('alice@pl', context({ tabs: () => [tab], nameOffers: () => [] }))[0]).toMatchObject({ kind: 'tab', address: 'alice@place/x', url: `${URL_OF_NAME}x` })
  })
})
