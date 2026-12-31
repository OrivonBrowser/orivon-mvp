import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { ADDRESSES } from '../../../protocols/address.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { currentDefault, currentSearchUrl, engineNames, modeEngines, resolveCurrent, toggleSearchMode, web3EngineNow } from '../search-current.js'
import type { SearchSources } from '../search-current.js'
import type { EngineView } from '../search-resolve.js'
import { useEngineSource } from '../search-engines.js'
import { SHIPPED_VIEWS, SHIPPED_WEB2, SHIPPED_WEB3, SITE_SEEDS, rowOf } from './shipped-engines.js'

const SEARCH = rowOf('orivon-search')
const EXPLORE = rowOf('explore')
const DUCK = rowOf('duckduckgo')
const BRAVE = rowOf('brave')

let stop: (() => void) | undefined
// Explore is an `ipfs://` address of a `.eth` name: it is the name's own origin while the IPFS package claims the scheme and a name resolver of `.eth` is on the integration path.
beforeEach(() => { stop = useEngineSource({ web2: () => SHIPPED_WEB2, web3: () => SHIPPED_WEB3 }); ADDRESSES.claimSchemes(ipfsClaims()); routeDomains('eth') })
afterEach(() => { stop?.(); ADDRESSES.claimSchemes([]); routeNothing() })

function sources (values: Record<string, string> = {}, engines: readonly EngineView[] = [...SHIPPED_VIEWS, ...SITE_SEEDS]): SearchSources {
  const all = { 'search.mode': 'web3', 'search.web3Engine': EXPLORE, 'search.engine': DUCK, 'search.customUrl': '', ...values }
  return { settings: { get: (key) => all[key] as string }, searchEngines: { all: () => engines } }
}

describe('the default engine of the address bar', () => {
  it('is the chosen engine in Web3 mode, named so the dropdown can say it', () => {
    expect(currentDefault(sources())).toEqual({ id: EXPLORE, name: 'Explore', template: 'ipfs://explore.orivonstack.eth/#/search?q=%s' })
  })

  it('is the Web2 engine in Web2 mode', () => {
    expect(currentDefault(sources({ 'search.mode': 'web2' }))).toMatchObject({ id: DUCK, name: 'DuckDuckGo' })
    expect(currentDefault(sources({ 'search.mode': 'web2', 'search.engine': BRAVE }))).toMatchObject({ id: BRAVE, name: 'Brave Search' })
  })

  it('does not let the Web2 choice change the Web3 engine, nor the reverse', () => {
    expect(currentDefault(sources({ 'search.engine': BRAVE }))?.id).toBe(EXPLORE)
    expect(currentDefault(sources({ 'search.mode': 'web2', 'search.web3Engine': 'nonesuch' }))?.id).toBe(DUCK)
  })

  it('falls back to the first Web3 engine for an id it does not know, or none', () => {
    expect(currentDefault(sources({ 'search.web3Engine': 'nonesuch' }))?.id).toBe(SEARCH)
    expect(currentDefault(sources({ 'search.web3Engine': '' }))).toEqual({ id: SEARCH, name: 'Orivon Search', template: 'ipfs://search.orivon.eth/?q=%s' })
  })

  it('is nothing while no engine of the mode is open: no shipped engine stands in', () => {
    stop?.()
    stop = useEngineSource({ web2: () => [], web3: () => [] })
    expect(currentDefault(sources({}, SITE_SEEDS))).toBeUndefined()
    expect(currentDefault(sources({ 'search.mode': 'web2' }, SITE_SEEDS))).toBeUndefined()
    expect(resolveCurrent(sources(), 'cats')).toMatchObject({ url: undefined, byKeyword: false })
    expect(currentSearchUrl(sources().settings, 'cats')).toBeUndefined()
    expect(engineNames(sources({}, SITE_SEEDS))).toEqual({ web3: '', web2: '' })
    // A keyword still searches the engine that holds it.
    expect(resolveCurrent(sources({}, SITE_SEEDS), 'w cats')).toMatchObject({ engine: { name: 'Wikipedia' }, byKeyword: true })
  })
})

describe('resolveCurrent', () => {
  it('sends a plain query to Explore in Web3 mode, as the form a search box submits, at the address a tab loads Explore from', () => {
    expect(resolveCurrent(sources(), 'free speech')).toMatchObject({
      engine: { id: EXPLORE, name: 'Explore' },
      url: 'https://explore.orivonstack.eth/#/search?q=free+speech',
      byKeyword: false
    })
  })

  it('sends it to Orivon Search when no Web3 engine was chosen, with the words in the address\'s own query', () => {
    expect(resolveCurrent(sources({ 'search.web3Engine': '' }), 'free speech & more').url).toBe('https://search.orivon.eth/?q=free+speech+%26+more')
  })

  it('sends it to the Web2 engine in Web2 mode', () => {
    expect(resolveCurrent(sources({ 'search.mode': 'web2' }), 'free speech').url).toBe('https://duckduckgo.com/?q=free+speech')
  })

  it('keeps a keyword working in both modes', () => {
    for (const mode of ['web3', 'web2']) {
      expect(resolveCurrent(sources({ 'search.mode': mode }), 'w solar eclipse')).toMatchObject({
        engine: { name: 'Wikipedia' },
        url: 'https://en.wikipedia.org/w/index.php?search=solar+eclipse',
        byKeyword: true
      })
    }
  })
})

describe('the engine without the engine store', () => {
  it('names the Web3 engine in Web3 mode and none in Web2 mode', () => {
    expect(web3EngineNow(sources().settings)).toMatchObject({ id: EXPLORE, label: 'Explore' })
    expect(web3EngineNow(sources({ 'search.mode': 'web2' }).settings)).toBeUndefined()
  })

  it('builds the same address the address bar does, for the menus and extensions that have only settings', () => {
    expect(currentSearchUrl(sources().settings, 'a b')).toBe('https://explore.orivonstack.eth/#/search?q=a+b')
    expect(currentSearchUrl(sources({ 'search.mode': 'web2', 'search.engine': 'custom', 'search.customUrl': 'https://s.example/?t=%s' }).settings, 'a b')).toBe('https://s.example/?t=a+b')
  })
})

describe('modeEngines', () => {
  const ICON = 'data:image/svg+xml;base64,PHN2Zy8+'

  it('gives the engine of each mode whichever mode is on, with the icon it carries', () => {
    stop?.()
    stop = useEngineSource({ web2: () => SHIPPED_WEB2, web3: () => SHIPPED_WEB3.map((engine) => ({ ...engine, iconUrl: `${ICON}#${engine.label}` })) })
    const views = SHIPPED_VIEWS.map((view) => view.id === DUCK ? { ...view, iconUrl: ICON } : view)
    const both = { web3: { name: 'Explore', iconUrl: `${ICON}#Explore` }, web2: { name: 'DuckDuckGo', iconUrl: ICON } }
    expect(modeEngines(sources({}, views))).toEqual(both)
    expect(modeEngines(sources({ 'search.mode': 'web2' }, views))).toEqual(both)
    expect(modeEngines(sources({ 'search.engine': BRAVE }, views)).web2).toEqual({ name: 'Brave Search' })
  })

  it('has no name and no icon for an address of the person\'s own, and null for a mode with no engine open', () => {
    expect(modeEngines(sources({ 'search.engine': 'custom', 'search.customUrl': 'https://s.example/?t=%s' })).web2).toEqual({ name: '' })
    stop?.()
    stop = useEngineSource({ web2: () => [], web3: () => [] })
    expect(modeEngines(sources({}, SITE_SEEDS))).toEqual({ web3: null, web2: null })
  })
})

describe('toggleSearchMode', () => {
  it('puts searches in the other mode, and back', () => {
    let mode: 'web3' | 'web2' = 'web3'
    const settings = { get: () => mode, set: (_key: 'search.mode', value: 'web3' | 'web2') => { mode = value } }
    toggleSearchMode(settings)
    expect(mode).toBe('web2')
    toggleSearchMode(settings)
    expect(mode).toBe('web3')
  })
})

describe('engineNames', () => {
  it('names the engine of each mode whichever mode is on, so a control can say what a switch does', () => {
    expect(engineNames(sources())).toEqual({ web3: 'Explore', web2: 'DuckDuckGo' })
    expect(engineNames(sources({ 'search.mode': 'web2', 'search.engine': BRAVE }))).toEqual({ web3: 'Explore', web2: 'Brave Search' })
  })

  it('leaves the Web2 name empty for an address that is none of the engines', () => {
    expect(engineNames(sources({ 'search.engine': 'custom', 'search.customUrl': 'https://s.example/?t=%s' })).web2).toBe('')
  })
})
