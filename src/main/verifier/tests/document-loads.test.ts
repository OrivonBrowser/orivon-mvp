import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { DocumentLoads, noteDocumentAnswer } from '../document-loads.js'
import type { AnsweredDocument, LoadingTab } from '../document-loads.js'

const SHOP = 'https://shop.eth'
const tab = (): LoadingTab & EventEmitter => new EventEmitter() as LoadingTab & EventEmitter
const start = (page: EventEmitter, over: { isMainFrame?: boolean, isSameDocument?: boolean } = {}): void => { page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, ...over }) }
const commit = (page: EventEmitter, url: string): void => { page.emit('did-navigate', {}, url) }

describe('the document a tab shows and how its files were served', () => {
  it('is what the answer to the page load said, once that page is the one the tab shows', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'unchecked-http')
    expect(loads.shown(page), 'nothing is shown by an answer the tab has not committed').toBeUndefined()
    commit(page, `${SHOP}/`)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'unchecked-http' })
  })

  it('is forgotten when the tab starts loading another document, and kept for a frame or a same-document navigation', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    start(page, { isMainFrame: false })
    start(page, { isSameDocument: true })
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'checked' })
    start(page)
    expect(loads.shown(page), 'a page that is leaving is no longer vouched for').toBeUndefined()
  })

  it('is taken from the answer of the navigation that committed, and from no other', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'unchecked-http')
    commit(page, `${SHOP}/`)
    start(page)
    loads.received(page, 'https://other.eth/', 'checked')
    start(page)
    commit(page, `${SHOP}/`)
    expect(loads.shown(page), 'an answer of a navigation that never committed').toBeUndefined()
    start(page)
    loads.received(page, 'https://other.eth/', 'checked')
    commit(page, `${SHOP}/`)
    expect(loads.shown(page), 'an answer for another address').toBeUndefined()
  })

  it('takes the answer that ended a redirect, and ignores a fragment', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    start(page)
    loads.received(page, 'https://old.eth/', undefined)
    loads.received(page, `${SHOP}/docs`, 'unchecked-https')
    commit(page, `${SHOP}/docs#intro`)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'unchecked-https' })
  })

  it('is nothing for a document whose answer carried no word, so a page nothing vouches for is never taken for a checked one', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    start(page)
    loads.received(page, `${SHOP}/`, undefined)
    commit(page, `${SHOP}/`)
    expect(loads.shown(page)).toBeUndefined()
    start(page)
    commit(page, `${SHOP}/`)
    expect(loads.shown(page), 'a document that came with no request').toBeUndefined()
  })

  it('keeps each tab\'s document apart', () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const [one, two] = [tab(), tab()]
    loads.received(one, `${SHOP}/`, 'unchecked-http')
    loads.received(two, `${SHOP}/`, 'checked')
    commit(one, `${SHOP}/`)
    commit(two, `${SHOP}/`)
    expect(loads.shown(one)?.under).toBe('unchecked-http')
    expect(loads.shown(two)?.under).toBe('checked')
  })
})

describe('noteDocumentAnswer', () => {
  const rig = () => {
    const loads = new DocumentLoads<LoadingTab & EventEmitter>()
    const page = tab()
    const pages = new Map([[7, page]])
    const note = (details: Partial<AnsweredDocument>): void => {
      noteDocumentAnswer(loads, { url: `${SHOP}/`, resourceType: 'mainFrame', webContentsId: 7, responseHeaders: { 'x-orivon-loaded-under': ['checked'] }, ...details }, (id) => pages.get(id))
      commit(page, `${SHOP}/`)
    }
    return { loads, page, note }
  }

  it('notes the header of a main frame\'s answer, whatever the case the header came in', () => {
    const { loads, page, note } = rig()
    note({})
    expect(loads.shown(page)?.under).toBe('checked')
    start(page)
    note({ responseHeaders: { 'X-Orivon-Loaded-Under': ['unchecked-http'] } })
    expect(loads.shown(page)?.under).toBe('unchecked-http')
  })

  it('notes no word for an answer without the header, with one it does not know, or with more than one', () => {
    for (const responseHeaders of [{}, undefined, { 'x-orivon-loaded-under': ['checked ok'] }, { 'x-orivon-loaded-under': ['checked', 'unchecked-http'] }, { 'x-orivon-loaded-under': [] }]) {
      const { loads, page, note } = rig()
      note({ responseHeaders } as Partial<AnsweredDocument>)
      expect(loads.shown(page), JSON.stringify(responseHeaders)).toBeUndefined()
    }
  })

  it('hears nothing of a frame\'s or a file\'s answer, of a request no tab made, or of a tab that is gone', () => {
    for (const over of [{ resourceType: 'subFrame' }, { resourceType: 'script' }, { webContentsId: undefined }, { webContentsId: 8 }]) {
      const { loads, page, note } = rig()
      note(over)
      expect(loads.shown(page), JSON.stringify(over)).toBeUndefined()
    }
  })
})
