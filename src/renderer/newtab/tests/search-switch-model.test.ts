import { describe, expect, it } from 'vitest'
import { readSearch, switchLabel } from '../search-switch-model.js'

const ICON = 'data:image/svg+xml;base64,PHN2Zy8+'
const both = { mode: 'web3', web3: { name: 'Orivon Search', iconUrl: ICON }, web2: { name: 'DuckDuckGo', iconUrl: ICON } }

describe('readSearch', () => {
  it('reads the mode and both engines', () => {
    expect(readSearch(both)).toEqual(both)
    expect(readSearch({ ...both, mode: 'web2' })?.mode).toBe('web2')
  })

  it('has no icon for an engine that carries none or names anything but an image it holds', () => {
    for (const iconUrl of [undefined, 7, 'https://duckduckgo.com/favicon.ico', 'data:text/html,x', 'javascript:0']) {
      expect(readSearch({ ...both, web2: { name: 'DuckDuckGo', iconUrl } })?.web2).toEqual({ name: 'DuckDuckGo', iconUrl: null })
    }
  })

  it('has no engine for a mode with none on, or one that is not well formed', () => {
    expect(readSearch({ mode: 'web3', web3: null, web2: { name: 3 } })).toEqual({ mode: 'web3', web3: null, web2: null })
  })

  it('is nothing for an answer that names no mode', () => {
    for (const answer of [null, undefined, 'web3', {}, { ...both, mode: 'web4' }]) expect(readSearch(answer)).toBeNull()
  })
})

describe('switchLabel', () => {
  const search = (over: Record<string, unknown> = {}) => readSearch({ ...both, ...over })!

  it('says which engine is in use and what a press switches to, as the address bar does', () => {
    expect(switchLabel(search())).toBe('Searching Web3 with Orivon Search. Click to search Web2 with DuckDuckGo.')
    expect(switchLabel(search({ mode: 'web2' }))).toBe('Searching Web2 with DuckDuckGo. Click to search Web3 with Orivon Search.')
  })

  it('leaves out the name of an address of the person\'s own', () => {
    expect(switchLabel(search({ web2: { name: '' } }))).toBe('Searching Web3 with Orivon Search. Click to search Web2.')
  })

  it('says so when the mode in use has no engine on', () => {
    expect(switchLabel(search({ web3: null }))).toBe('No Web3 search engine is on. Click to search Web2 with DuckDuckGo.')
  })
})
