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
})
