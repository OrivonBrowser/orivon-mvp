import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { describe, expect, it } from 'vitest'
import { INPUT_MS, openedByPerson, startedByBrowser, startedByPerson, watchOpenings } from '../person-opened.js'

const NEVER = { at: null, consumed: false }

describe('a page the person asked for', () => {
  it('is one the browser started, or one a page started right after a click or key on it', () => {
    expect(startedByPerson(null, NEVER, 0)).toBe(true)
    expect(startedByPerson(undefined, NEVER, 0)).toBe(true)
    expect(startedByPerson({}, NEVER, 0)).toBe(false)
    expect(startedByPerson({}, { at: 1_000, consumed: false }, 1_000 + INPUT_MS)).toBe(true)
    expect(startedByPerson({}, { at: 1_000, consumed: false }, 1_001 + INPUT_MS)).toBe(false)
  })

  it('is told by the start of the last navigation of the tab\'s own page', () => {
    const app = new EventEmitter()
    watchOpenings(app as never)
    const contents = new EventEmitter()
    app.emit('web-contents-created', {}, contents)
    const start = (details: { isMainFrame: boolean, isSameDocument: boolean, initiator: unknown }): boolean => { contents.emit('did-start-navigation', details); return openedByPerson(contents as unknown as WebContents) }
    expect(openedByPerson(contents as unknown as WebContents)).toBe(true)
    expect(start({ isMainFrame: true, isSameDocument: false, initiator: {} })).toBe(false)
    expect(start({ isMainFrame: false, isSameDocument: false, initiator: null }), 'a frame of it').toBe(false)
    expect(start({ isMainFrame: true, isSameDocument: true, initiator: null }), 'a place in it').toBe(false)
    expect(start({ isMainFrame: true, isSameDocument: false, initiator: null })).toBe(true)
  })

  it('keeps the address the browser started the last navigation with, and none for one a page started', () => {
    const app = new EventEmitter()
    watchOpenings(app as never)
    const contents = new EventEmitter()
    app.emit('web-contents-created', {}, contents)
    const asked = contents as unknown as WebContents
    expect(startedByBrowser(asked)).toBeNull()
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, initiator: null, url: 'https://typed.example/' })
    expect(startedByBrowser(asked)).toBe('https://typed.example/')
    contents.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, initiator: {}, url: 'https://elsewhere.example/' })
    expect(startedByBrowser(asked)).toBeNull()
  })
})
