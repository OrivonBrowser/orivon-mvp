import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useEngineSource } from '../../browsing/search-engines.js'
import type { OpenEngine } from '../../browsing/search-engines.js'
import { SHIPPED_VIEWS, SHIPPED_WEB2, SHIPPED_WEB3, rowOf } from '../../browsing/tests/shipped-engines.js'
import { newTabSearch } from '../newtab-search.js'
import type { NewTabSearch, NewTabSearchSources } from '../newtab-search.js'

let web3: readonly OpenEngine[] = SHIPPED_WEB3
let stop: (() => void) | undefined
beforeEach(() => { web3 = SHIPPED_WEB3; stop = useEngineSource({ web2: () => SHIPPED_WEB2, web3: () => web3 }) })
afterEach(() => { stop?.() })

function build (values: Record<string, string> = {}): { search: NewTabSearch, set: (key: string, value: string) => void, enginesChanged: () => void, listening: () => number, read: ReturnType<typeof vi.fn> } {
  const held: Record<string, string> = { 'search.mode': 'web3', 'search.web3Engine': '', 'search.engine': '', 'search.customUrl': '', ...values }
  const settingsListeners = new Set<(change: { key: string }) => void>()
  const engineListeners = new Set<() => void>()
  const set = (key: string, value: string): void => { held[key] = value; for (const listener of [...settingsListeners]) listener({ key }) }
  const following = <T>(listeners: Set<T>) => (listener: T) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  const read = vi.fn((key: string) => held[key])
  const sources = {
    settings: { get: read, set, onChange: following(settingsListeners) },
    searchEngines: { all: () => SHIPPED_VIEWS, onChange: following(engineListeners) }
  } as unknown as NewTabSearchSources
  return { search: newTabSearch(sources), set, enginesChanged: () => { for (const listener of [...engineListeners]) listener() }, listening: () => settingsListeners.size + engineListeners.size, read }
}

describe('what the new tab\'s search box is told', () => {
  it('is the mode, Orivon Search for the Web3 and DuckDuckGo for the Web2 on a profile that chose nothing', () => {
    expect(build().search.shown()).toEqual({ mode: 'web3', web3: { name: 'Orivon Search' }, web2: { name: 'DuckDuckGo' } })
  })

  it('changes the mode alone at a press, and back at the next', () => {
    const { search } = build({ 'search.engine': rowOf('brave') })
    const before = search.shown()
    search.toggle()
    expect(search.shown()).toEqual({ ...before, mode: 'web2' })
    search.toggle()
    expect(search.shown()).toEqual(before)
  })

  it('tells of a change of the mode, of either engine and of an engine\'s icon, and of nothing it does not show', () => {
    const { search, set, enginesChanged, listening, read } = build()
    const told = vi.fn()
    const end = search.onChange(told)
    read.mockClear()
    set('appearance.theme', 'dark')
    expect(read, 'a setting that decides no search reads nothing').not.toHaveBeenCalled()
    enginesChanged()
    expect(told).not.toHaveBeenCalled()
    set('search.mode', 'web2')
    expect(told).toHaveBeenCalledTimes(1)
    set('search.web3Engine', rowOf('explore'))
    expect(told).toHaveBeenCalledTimes(2)
    set('search.engine', rowOf('brave'))
    expect(told).toHaveBeenCalledTimes(3)
    web3 = SHIPPED_WEB3.map((engine) => ({ ...engine, iconUrl: 'data:image/png;base64,AA==' }))
    enginesChanged()
    expect(told).toHaveBeenCalledTimes(4)
    end()
    expect(listening()).toBe(0)
  })
})
