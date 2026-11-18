import { describe, expect, it } from 'vitest'
import { CUSTOM_SEARCH_ENGINE, SEARCH_ENGINES, WEB3_SEARCH_ENGINES, isValidSearchTemplate } from '../../../../main/browsing/search-engines.js'
import { searchFactsOf, searchSource } from '../../../../main/integrations/builtins/search.js'
import { SETTINGS } from '../../../../main/settings/schema.js'
import { CUSTOM_ENGINE, FALLBACK_ENGINE, MODES, SEARCH_KEYS, customAddressProblem, engineProblem, engineRowOf, engineSmall, isOpen, modeOf, searchPage } from '../search-model.js'
import type { CustomOption, EngineOption, SearchValues } from '../search-model.js'
import type { IntegrationRow } from '../types.js'

function row (engine: string, mode: 'web3' | 'web2', extra: Partial<IntegrationRow> = {}, address?: string): IntegrationRow {
  return {
    id: mode === 'web3' ? `builtin:search-web3-${engine}` : `builtin:search-${engine}`, key: 'search', type: 'search', name: engine.toUpperCase(), builtIn: true, state: 'on', order: 0, isDefault: false,
    health: { status: 'working' }, privateWindows: true, search: { mode, engine, ...(address === undefined ? {} : { address }) }, ...extra
  }
}

const EXPLORE = row('explore', 'web3', {}, 'ipfs://explore.example.eth/#/search?q=%s')
const DUCK = row('duckduckgo', 'web2', {}, 'https://duckduckgo.com/?q=%s')
const BRAVE = row('brave', 'web2', {}, 'https://search.brave.com/search?q=%s')
const ROWS = [EXPLORE, DUCK, BRAVE]
const values = (over: Partial<SearchValues> = {}): SearchValues => ({ mode: 'web3', web3Engine: 'explore', engine: 'duckduckgo', customUrl: '', ...over })
const rowsOf = (panel: ReturnType<typeof searchPage>['panels'][number]): EngineOption[] => panel.options.filter((option): option is EngineOption => option.kind === 'row')
const chosenNames = (panel: ReturnType<typeof searchPage>['panels'][number]): string[] => panel.options.filter((option) => option.chosen).map((option) => option.kind === 'row' ? option.row.name : 'custom')

describe('the two panels of the Search page', () => {
  it('are the Web3 first and the Web2, each with its own engines and its own words', () => {
    const { panels } = searchPage(ROWS, values())
    expect(panels.map((panel) => [panel.mode, panel.title, panel.sub])).toEqual([
      ['web3', 'Web3 search', 'Sites on IPFS with ENS names.'],
      ['web2', 'Web2 search', 'Ordinary search engines.']
    ])
    expect(rowsOf(panels[0] as never).map((option) => option.row.name)).toEqual(['EXPLORE'])
    expect(rowsOf(panels[1] as never).map((option) => option.row.name)).toEqual(['DUCKDUCKGO', 'BRAVE'])
  })

  it('light the panel of the mode in use, which says so, and the other says when it is used', () => {
    const web3 = searchPage(ROWS, values({ mode: 'web3' })).panels
    expect(web3.map((panel) => [panel.used, panel.status])).toEqual([[true, 'Used now'], [false, 'Used when you switch to Web2']])
    const web2 = searchPage(ROWS, values({ mode: 'web2' })).panels
    expect(web2.map((panel) => [panel.used, panel.status])).toEqual([[false, 'Used when you switch to Web3'], [true, 'Used now']])
  })

  it('read the mode as main does: Web3 unless the setting says Web2', () => {
    expect(modeOf({ mode: 'web2' })).toBe('web2')
    expect([undefined, 'web3', 'anything'].map((mode) => modeOf({ mode }))).toEqual(['web3', 'web3', 'web3'])
    expect(MODES).toEqual(['web3', 'web2'])
  })

  it('keep a default each, whichever mode is in use, so a choice in one never moves the other', () => {
    for (const mode of ['web3', 'web2']) {
      const { panels } = searchPage(ROWS, values({ mode, web3Engine: 'explore', engine: 'brave' }))
      expect(panels.map(chosenNames)).toEqual([['EXPLORE'], ['BRAVE']])
    }
  })
})

describe('the engine a mode searches with', () => {
  it('is the one its setting names while that engine is on', () => {
    expect(engineRowOf(ROWS, 'web2', 'brave')?.name).toBe('BRAVE')
  })

  it('is the first one that is on when the setting names none that is: an unknown id, an engine that is off, or one Orivon turned off', () => {
    expect(engineRowOf(ROWS, 'web2', 'gone')?.name).toBe('DUCKDUCKGO')
    expect(engineRowOf([{ ...DUCK, state: 'off' }, BRAVE], 'web2', 'duckduckgo')?.name).toBe('BRAVE')
    expect(engineRowOf([{ ...DUCK, state: 'off', turnedOff: 'revoked' }, BRAVE], 'web2', 'duckduckgo')?.name).toBe('BRAVE')
  })

  it('is none while no engine of the mode is on, and a row that is off cannot be chosen', () => {
    expect(engineRowOf([{ ...EXPLORE, state: 'off' }, DUCK], 'web3', 'explore')).toBeUndefined()
    const { panels } = searchPage([EXPLORE, { ...DUCK, state: 'off' }], values({ engine: 'duckduckgo' }))
    const web2 = rowsOf(panels[1] as never)
    expect(web2.map((option) => [option.open, option.chosen])).toEqual([[false, false]])
    expect(isOpen({ ...DUCK, state: 'on', turnedOff: 'x' })).toBe(false)
  })

  it('is read among the rows of its own mode: an id both modes share is two engines', () => {
    const twin = row('explore', 'web2', {}, 'https://explore.example/?q=%s')
    expect(engineRowOf([EXPLORE, twin], 'web2', 'explore')?.id).toBe(twin.id)
    expect(engineRowOf([EXPLORE, twin], 'web3', 'explore')?.id).toBe(EXPLORE.id)
  })

  it('keeps the person\'s order, and puts an engine a site offered in the panel of the Web2', () => {
    const site: IntegrationRow = { ...row('https://site.example#search', 'web2', {}, 'https://search.example/?q=%s'), id: 'https://site.example#search', builtIn: false, site: 'site.example', name: 'Site search' }
    const { panels } = searchPage([EXPLORE, DUCK, site, BRAVE], values())
    expect(rowsOf(panels[1] as never).map((option) => option.row.name)).toEqual(['DUCKDUCKGO', 'Site search', 'BRAVE'])
  })

  it('leaves out a row of another type and a search row main sent no facts for', () => {
    const other: IntegrationRow = { ...DUCK, id: 'x', type: 'catalogue' }
    const bare: IntegrationRow = { ...DUCK, id: 'y' }
    delete (bare as { search?: unknown }).search
    const { panels } = searchPage([EXPLORE, other, bare], values())
    expect(panels.flatMap((panel) => rowsOf(panel))).toHaveLength(1)
  })
})

describe('the person\'s own search address', () => {
  const custom = (panels: ReturnType<typeof searchPage>['panels']): CustomOption | undefined => panels[1]?.options.find((option): option is CustomOption => option.kind === 'custom')

  it('is the last choice of the Web2 panel and of no other', () => {
    const { panels } = searchPage(ROWS, values())
    expect(panels[1]?.options.at(-1)?.kind).toBe('custom')
    expect(panels[0]?.options.some((option) => option.kind === 'custom')).toBe(false)
  })

  it('is the default of the Web2 when `search.engine` names it, and then no engine row is', () => {
    const { panels } = searchPage(ROWS, values({ engine: CUSTOM_ENGINE, customUrl: 'https://s.example/?q=%s' }))
    expect(custom(panels)).toEqual({ kind: 'custom', chosen: true, url: 'https://s.example/?q=%s' })
    expect(chosenNames(panels[1] as never)).toEqual(['custom'])
    expect(chosenNames(searchPage(ROWS, values()).panels[1] as never)).toEqual(['DUCKDUCKGO'])
  })

  it('carries no address that is not text', () => {
    expect(custom(searchPage(ROWS, values({ customUrl: undefined })).panels)?.url).toBe('')
  })
})

describe('the check of the person\'s own address', () => {
  it('says nothing of an empty field and of an address a search can go to', () => {
    expect(customAddressProblem('')).toBeNull()
    expect(customAddressProblem('   ')).toBeNull()
    expect(customAddressProblem('https://search.example/?q=%s')).toBeNull()
    expect(customAddressProblem('http://localhost:8080/?q=%s')).toBeNull()
  })

  it.each([
    ['search.example/?q=%s', 'It must start with https://'],
    ['http://search.example/?q=%s', 'It must start with https://'],
    ['ftp://search.example/?q=%s', 'It must start with https://'],
    ['https://search.example/', 'It needs %s where your words go.'],
    ['https://%s.example/', '%s cannot be part of the site name.'],
    ['https://user:pass@search.example/?q=%s', 'It cannot hold a name or a password.']
  ])('says what is wrong with %s', (address, words) => {
    expect(customAddressProblem(address)).toBe(words)
  })

  it('judges as main does: it finds a problem with exactly the addresses main refuses', () => {
    const cases = [
      'https://search.example/?q=%s', 'https://search.example/%s', 'https://search.example:8443/s?q=%s#%s', 'http://127.0.0.1:8080/?q=%s', 'http://[::1]/?q=%s', 'http://localhost/?q=%s',
      'http://search.example/?q=%s', 'search.example/?q=%s', 'https://search.example/', 'https://%s.example/', 'https://search.example%s/', 'https://user@search.example/?q=%s',
      'https://user:pass@search.example/?q=%s', 'ftp://search.example/?q=%s', 'javascript:%s', 'https://', 'https:///?q=%s', `https://search.example/?q=%s${'x'.repeat(2048)}`
    ]
    for (const address of cases) expect(customAddressProblem(address) === null, address).toBe(isValidSearchTemplate(address))
  })
})

describe('the words of an engine\'s row', () => {
  it('say where a Web3 engine searches, and a Web2 engine\'s host without its www.', () => {
    expect(engineSmall(EXPLORE)).toBe('Searches ipfs://explore.example.eth')
    expect(engineSmall(row('startpage', 'web2', {}, 'https://www.startpage.com/do/search?q=%s'))).toBe('startpage.com')
    expect(engineSmall(BRAVE)).toBe('search.brave.com')
  })

  it('name the site that offered an engine, after its host unless it is the same', () => {
    const site = (address: string, from: string): IntegrationRow => ({ ...row('s', 'web2', {}, address), builtIn: false, site: from })
    expect(engineSmall(site('https://search.example/?q=%s', 'site.example'))).toBe('search.example · from site.example')
    expect(engineSmall(site('https://site.example/?q=%s', 'site.example'))).toBe('from site.example')
    expect(engineSmall({ ...site('https://x.example/', 'site.example'), search: { mode: 'web2', engine: 's' } })).toBe('from site.example')
  })

  it('say why Orivon turned an engine off, or what is wrong with it, and nothing while it works or is only off', () => {
    expect(engineProblem({ ...DUCK, state: 'off', turnedOff: 'revoked' })).toBe('Turned off by Orivon: revoked')
    expect(engineProblem({ ...DUCK, health: { status: 'failing', reason: 'no answer' } })).toBe('Failing: no answer')
    expect(engineProblem(DUCK)).toBeUndefined()
    expect(engineProblem({ ...DUCK, state: 'off', health: { status: 'off' } })).toBeUndefined()
  })
})

describe('the path of a search', () => {
  const read = (page: ReturnType<typeof searchPage>): string[] => page.path.chips.map((chip) => `${chip.look}: ${[chip.pre, chip.text].filter((part) => part !== undefined).join(' ')}`)

  it('runs from what is typed through the mode in use and its engine to the address it opens', () => {
    const page = searchPage(ROWS, values())
    expect(read(page)).toEqual(['cause: You type uniswap', 'first: Web3', 'step: EXPLORE', 'answer: ipfs://explore.example.eth/#/search?q=uniswap'])
    expect(page.path.words).toBe('You type uniswap, searched on the Web3 with EXPLORE, which opens ipfs://explore.example.eth/#/search?q=uniswap.')
  })

  it('follows the mode and the engine of that mode', () => {
    const page = searchPage(ROWS, values({ mode: 'web2', engine: 'brave' }))
    expect(read(page)).toEqual(['cause: You type uniswap', 'first: Web2', 'step: BRAVE', 'answer: https://search.brave.com/search?q=uniswap'])
  })

  it('reads the first engine that is on when the setting names one that is not', () => {
    expect(read(searchPage([EXPLORE, { ...DUCK, state: 'off' }, BRAVE], values({ mode: 'web2', engine: 'duckduckgo' }))).at(2)).toBe('step: BRAVE')
  })

  it('opens the person\'s own address with the word in it, and says so when it cannot be used, naming the engine that searches instead', () => {
    expect(read(searchPage(ROWS, values({ mode: 'web2', engine: CUSTOM_ENGINE, customUrl: 'https://s.example/?q=%s' })))).toEqual(['cause: You type uniswap', 'first: Web2', 'step: Your search address', 'answer: https://s.example/?q=uniswap'])
    const unusable = searchPage(ROWS, values({ mode: 'web2', engine: CUSTOM_ENGINE, customUrl: 'http://s.example/?q=%s' }))
    expect(read(unusable).slice(2)).toEqual(['step: Your search address', 'miss: Not set yet, so DUCKDUCKGO is used'])
    expect(read(searchPage(ROWS, values({ mode: 'web2', engine: CUSTOM_ENGINE }))).at(-1)).toBe('miss: Not set yet, so DUCKDUCKGO is used')
  })

  it('names the engine the address bar searches with while no engine of the mode is on, which is the first one Orivon ships', () => {
    const web3 = searchPage([{ ...EXPLORE, state: 'off' }, DUCK], values())
    expect(read(web3)).toEqual(['cause: You type uniswap', 'first: Web3', 'step: EXPLORE', 'answer: ipfs://explore.example.eth/#/search?q=uniswap'])
    expect(web3.panels[0]?.options.some((option) => option.chosen)).toBe(false)
    expect(read(searchPage([EXPLORE, { ...DUCK, state: 'off' }, { ...BRAVE, state: 'off' }], values({ mode: 'web2' })))).toEqual(['cause: You type uniswap', 'first: Web2', 'step: DUCKDUCKGO', 'answer: https://duckduckgo.com/?q=uniswap'])
    const own = searchPage([EXPLORE, { ...DUCK, state: 'off' }, { ...BRAVE, state: 'off' }], values({ mode: 'web2', engine: CUSTOM_ENGINE }))
    expect(read(own).at(-1)).toBe('miss: Not set yet, so DUCKDUCKGO is used')
  })

  it('says no engine is on only when the engine to name is not among the rows', () => {
    expect(read(searchPage([{ ...DUCK, state: 'off' }], values()))).toEqual(['cause: You type uniswap', 'first: Web3', 'miss: No Web3 engine is on'])
  })
})

describe('what the page copies from main', () => {
  it('is the id main keeps for the person\'s own address, the settings main holds, and the facts main sends of each engine it ships', () => {
    expect(CUSTOM_ENGINE).toBe(CUSTOM_SEARCH_ENGINE)
    expect(FALLBACK_ENGINE).toEqual({ web3: WEB3_SEARCH_ENGINES[0]?.id, web2: SEARCH_ENGINES[0]?.id })
    for (const key of SEARCH_KEYS) expect(Object.hasOwn(SETTINGS, key), key).toBe(true)
    // Every engine row Orivon ships draws a mode, an id Settings keeps and an address a search can go to.
    const shipped = searchSource().map((source) => searchFactsOf({ ...source, state: 'on', order: 0 } as never))
    expect(shipped.map((facts) => facts?.engine)).toEqual([...WEB3_SEARCH_ENGINES, ...SEARCH_ENGINES].map((engine) => engine.id))
    expect(shipped.every((facts) => facts?.address?.includes('%s') === true)).toBe(true)
  })
})
