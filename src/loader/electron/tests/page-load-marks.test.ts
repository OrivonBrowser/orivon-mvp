import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { createPageLoads } from '../../serve/page-loads.js'
import { notePageLoadsOf } from '../page-load-marks.js'

// What the tab does is Electron's: the events carry `details` as Electron 44 gives them. What this suite holds is which of them count as a page load.

function tab (): { contents: EventEmitter, loads: ReturnType<typeof createPageLoads> } {
  const contents = new EventEmitter()
  const loads = createPageLoads()
  notePageLoadsOf(contents, loads)
  return { contents, loads }
}
const frame = (url: string, origin: string, top: string = origin): { url: string, origin: string, top: { origin: string } } => ({ url, origin, top: { origin: top } })
const details = (over: Record<string, unknown> = {}): { url: string, isMainFrame: boolean, isSameDocument: boolean } => ({ url: 'https://site.eth/', isMainFrame: true, isSameDocument: false, ...over })

describe('notePageLoadsOf', () => {
  it('notes the load a tab starts in its main frame', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details())
    expect(loads.take('https://site.eth/')).toBe(true)
  })

  it('notes the address a main frame is redirected to', () => {
    const { contents, loads } = tab()
    contents.emit('did-redirect-navigation', details({ url: 'https://site.eth/app/index.html' }))
    expect(loads.take('https://site.eth/app/index.html')).toBe(true)
  })

  it('notes no frame inside the page: a page can start those itself', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details({ isMainFrame: false }))
    contents.emit('did-redirect-navigation', details({ isMainFrame: false }))
    expect(loads.take('https://site.eth/')).toBe(false)
  })

  it('notes no change inside the same document', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details({ isSameDocument: true }))
    expect(loads.take('https://site.eth/')).toBe(false)
  })

  it('notes no load the page started from its own origin: Electron reports the start of one that is then stopped', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details({ initiator: frame('https://site.eth/app/', 'https://site.eth') }))
    contents.emit('did-redirect-navigation', details({ initiator: frame('https://site.eth/app/', 'https://site.eth') }))
    expect(loads.take('https://site.eth/')).toBe(false)
  })

  it('notes no load a blank or srcdoc frame of the page started', () => {
    for (const url of ['about:blank', 'about:srcdoc', '']) {
      const { contents, loads } = tab()
      contents.emit('did-start-navigation', details({ initiator: frame(url, 'https://site.eth', 'https://site.eth') }))
      expect(loads.take('https://site.eth/')).toBe(false)
    }
  })

  it('notes no load a frame the page holds started, whatever its own origin', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details({ initiator: frame('about:srcdoc', 'null', 'https://site.eth') }))
    contents.emit('did-start-navigation', details({ initiator: frame('https://other.example/', 'https://other.example', 'https://site.eth') }))
    expect(loads.take('https://site.eth/')).toBe(false)
  })

  it('notes a load another origin started, and one with no initiator (a typed address, a reload, Back)', () => {
    const { contents, loads } = tab()
    contents.emit('did-start-navigation', details({ initiator: frame('https://other.example/', 'https://other.example') }))
    expect(loads.take('https://site.eth/')).toBe(true)
    contents.emit('did-start-navigation', details({ initiator: null }))
    expect(loads.take('https://site.eth/')).toBe(true)
  })
})
