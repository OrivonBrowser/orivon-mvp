import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { DocumentLoads, noteDocumentAnswer } from '../document-loads.js'
import type { AnsweredDocument, LoadingTab } from '../document-loads.js'

const SHOP = 'https://shop.eth'
const OTHER = 'https://other.eth'
type Page = LoadingTab & EventEmitter & { readonly session: object }
const SESSION = {}
const tab = (session: object = SESSION): Page => Object.assign(new EventEmitter(), { session }) as Page
const start = (page: EventEmitter, over: { isMainFrame?: boolean, isSameDocument?: boolean } = {}): void => { page.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false, ...over }) }
const commit = (page: EventEmitter, url: string): void => { page.emit('did-navigate', {}, url) }
const loadsOf = (): DocumentLoads<Page> => new DocumentLoads<Page>((page) => page.session)

describe('the document a tab shows and how its files were served', () => {
  it('is what the answer to the page load said, once that page is the one the tab shows', () => {
    const loads = loadsOf()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'unchecked-http')
    expect(loads.shown(page), 'nothing is shown by an answer the tab has not committed').toBeUndefined()
    commit(page, `${SHOP}/`)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'unchecked-http' })
  })

  it('is kept when the tab starts a navigation that does not commit: a link to another scheme, a download, a stopped or held load', () => {
    const loads = loadsOf()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    for (const over of [{ isMainFrame: false }, { isSameDocument: true }, {}]) start(page, over)
    expect(loads.shown(page), 'a navigation to bitcoin: or mailto: started and never committed').toEqual({ origin: SHOP, under: 'checked' })
    loads.received(page, `${OTHER}/`, 'unchecked-http')
    start(page)
    expect(loads.shown(page), 'an answer to a navigation that was stopped').toEqual({ origin: SHOP, under: 'checked' })
  })

  it('is replaced only by a main-frame commit, by the answer that commit came with', () => {
    const loads = loadsOf()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'unchecked-http')
    commit(page, `${SHOP}/`)
    start(page)
    loads.received(page, `${OTHER}/`, 'checked')
    commit(page, `${OTHER}/`)
    expect(loads.shown(page)).toEqual({ origin: OTHER, under: 'checked' })
  })

  it('is nothing when the commit has no answer of its own, so a document an earlier answer vouched for is not taken for the one that replaced it', () => {
    const loads = loadsOf()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'unchecked-http')
    commit(page, `${SHOP}/`)
    start(page)
    loads.received(page, `${OTHER}/`, 'checked')
    start(page)
    commit(page, `${SHOP}/`)
    expect(loads.shown(page), 'an answer of a navigation that never committed').toBeUndefined()
    loads.received(page, `${SHOP}/`, 'checked')
    start(page)
    loads.received(page, `${OTHER}/`, 'checked')
    commit(page, `${SHOP}/`)
    expect(loads.shown(page), 'an answer for another address').toBeUndefined()
  })

  it('takes the answer that ended a redirect, and ignores a fragment', () => {
    const loads = loadsOf()
    const page = tab()
    start(page)
    loads.received(page, 'https://old.eth/', undefined)
    loads.received(page, `${SHOP}/docs`, 'unchecked-https')
    commit(page, `${SHOP}/docs#intro`)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'unchecked-https' })
  })

  it('is nothing for a document whose answer carried no word', () => {
    const loads = loadsOf()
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
    const loads = loadsOf()
    const [one, two] = [tab(), tab()]
    loads.received(one, `${SHOP}/`, 'unchecked-http')
    loads.received(two, `${SHOP}/`, 'checked')
    commit(one, `${SHOP}/`)
    commit(two, `${SHOP}/`)
    expect(loads.shown(one)?.under).toBe('unchecked-http')
    expect(loads.shown(two)?.under).toBe('checked')
  })
})

describe('a file of an unprotected mount answered after the document committed', () => {
  it('makes the document an unprotected one, until the next commit replaces it', () => {
    const loads = loadsOf()
    const page = tab()
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    loads.tainted(page, SHOP)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'unchecked-http' })
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'checked' })
  })

  it('leaves alone a document of another origin, a tab with no document, and an answer of the document\'s own kind', () => {
    const loads = loadsOf()
    const page = tab()
    loads.tainted(page, SHOP)
    expect(loads.shown(page), 'no document is shown').toBeUndefined()
    loads.received(page, `${SHOP}/`, 'checked')
    commit(page, `${SHOP}/`)
    loads.tainted(page, OTHER)
    expect(loads.shown(page)).toEqual({ origin: SHOP, under: 'checked' })
  })
})

describe('whether any tab of a session shows an origin\'s document served over plain http', () => {
  it('is true for every tab of the session while one holds such a document, and false once it left, was replaced or was destroyed', () => {
    const loads = loadsOf()
    const [one, two, away] = [tab(), tab(), tab({})]
    loads.received(one, `${SHOP}/`, 'unchecked-http')
    commit(one, `${SHOP}/`)
    expect(loads.uncheckedHttpIn(two, SHOP), 'a second tab of the same session').toBe(true)
    expect(loads.uncheckedHttpIn(two, OTHER), 'another origin').toBe(false)
    expect(loads.uncheckedHttpIn(away, SHOP), 'a tab of another session').toBe(false)

    loads.received(one, `${SHOP}/`, 'checked')
    start(one)
    commit(one, `${SHOP}/`)
    expect(loads.uncheckedHttpIn(two, SHOP), 'replaced by a checked document').toBe(false)

    loads.received(one, `${SHOP}/`, 'unchecked-http')
    commit(one, `${SHOP}/`)
    one.emit('destroyed')
    expect(loads.uncheckedHttpIn(two, SHOP), 'the tab is gone').toBe(false)
  })

  it('counts a document that was checked until a file said otherwise, and counts two tabs once each', () => {
    const loads = loadsOf()
    const [one, two, other] = [tab(), tab(), tab()]
    for (const page of [one, two, other]) {
      loads.received(page, `${SHOP}/`, 'checked')
      commit(page, `${SHOP}/`)
    }
    loads.tainted(one, SHOP)
    loads.tainted(one, SHOP)
    loads.tainted(two, SHOP)
    expect(loads.uncheckedHttpIn(other, SHOP)).toBe(true)
    loads.received(one, `${SHOP}/`, 'checked')
    commit(one, `${SHOP}/`)
    expect(loads.uncheckedHttpIn(other, SHOP), 'the second tab still holds one').toBe(true)
    two.emit('destroyed')
    expect(loads.uncheckedHttpIn(other, SHOP)).toBe(false)
  })

  it('does not drop a document the tab is leaving: a navigation that has not committed still shows it', () => {
    const loads = loadsOf()
    const [one, two] = [tab(), tab()]
    loads.received(one, `${SHOP}/`, 'unchecked-http')
    commit(one, `${SHOP}/`)
    start(one)
    expect(loads.uncheckedHttpIn(two, SHOP)).toBe(true)
  })
})

describe('noteDocumentAnswer', () => {
  const rig = () => {
    const loads = loadsOf()
    const page = tab()
    const pages = new Map([[7, page]])
    const hear = (details: Partial<AnsweredDocument>): void => {
      noteDocumentAnswer(loads, { url: `${SHOP}/`, resourceType: 'mainFrame', webContentsId: 7, responseHeaders: { 'x-orivon-loaded-under': ['checked'] }, ...details }, (id) => pages.get(id))
    }
    const note = (details: Partial<AnsweredDocument>): void => {
      hear(details)
      commit(page, `${SHOP}/`)
    }
    return { loads, page, hear, note }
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

  it('makes the shown document an unprotected one on a file of its own origin that an unprotected mount answered, of whatever kind', () => {
    for (const resourceType of ['subFrame', 'script', 'xhr', 'image', 'stylesheet']) {
      const { loads, page, hear, note } = rig()
      note({})
      hear({ resourceType, url: `${SHOP}/app.js`, responseHeaders: { 'x-orivon-loaded-under': ['unchecked-http'] } })
      expect(loads.shown(page), resourceType).toEqual({ origin: SHOP, under: 'unchecked-http' })
    }
  })

  it('leaves the shown document as it was on a file that was checked, one with no word, one of another origin, or one no tab asked for', () => {
    const unprotected = { 'x-orivon-loaded-under': ['unchecked-http'] }
    for (const over of [
      { resourceType: 'script', url: `${SHOP}/app.js`, responseHeaders: { 'x-orivon-loaded-under': ['checked'] } },
      { resourceType: 'script', url: `${SHOP}/app.js`, responseHeaders: {} },
      { resourceType: 'script', url: `${OTHER}/app.js`, responseHeaders: unprotected },
      { resourceType: 'script', url: `${SHOP}/app.js`, responseHeaders: unprotected, webContentsId: undefined },
      { resourceType: 'script', url: `${SHOP}/app.js`, responseHeaders: unprotected, webContentsId: 8 }
    ]) {
      const { loads, page, hear, note } = rig()
      note({})
      hear(over)
      expect(loads.shown(page), JSON.stringify(over)).toEqual({ origin: SHOP, under: 'checked' })
    }
  })

  it('hears nothing of a main frame\'s answer from a request no tab made, or from a tab that is gone', () => {
    for (const over of [{ webContentsId: undefined }, { webContentsId: 8 }]) {
      const { loads, page, note } = rig()
      note(over)
      expect(loads.shown(page), JSON.stringify(over)).toBeUndefined()
    }
  })
})
