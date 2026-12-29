import { EventEmitter } from 'node:events'
import { describe, expect, it } from 'vitest'
import { DocumentLoads } from '../document-loads.js'
import type { LoadingTab, ServingIntegration } from '../document-loads.js'

// The document a tab shows keeps the integration that answered the navigation that committed it, so what is read of the page later is read against that
// integration and not against whichever one serves its scheme by then.
const PAGE = 'https://hello.fixproto.orivon'
type Page = LoadingTab & EventEmitter & { readonly session: object }
const SESSION = {}
const tab = (): Page => Object.assign(new EventEmitter(), { session: SESSION }) as Page
const commit = (page: EventEmitter, url: string): void => { page.emit('did-navigate', {}, url) }
const FIRST: ServingIntegration = { row: 'p0123456789ab', name: 'First row' }
const SECOND: ServingIntegration = { row: 'p0123456789ac', name: 'Second row' }

function loadsServedBy (now: () => ServingIntegration | undefined): DocumentLoads<Page> {
  return new DocumentLoads<Page>((page) => page.session, (url) => url.startsWith(PAGE) ? now() : undefined)
}

describe('the integration a tab\'s document was served by', () => {
  it('is the one that served the answer, read when the answer arrived, once the tab commits that page', () => {
    let serving: ServingIntegration | undefined = FIRST
    const loads = loadsServedBy(() => serving)
    const page = tab()
    loads.received(page, `${PAGE}/`, 'unchecked-https')
    serving = SECOND
    commit(page, `${PAGE}/`)
    expect(loads.shown(page)).toEqual({ origin: PAGE, under: 'unchecked-https', servedBy: FIRST })
  })

  it('stays the integration of the document when the scheme is served by another row afterwards', () => {
    let serving: ServingIntegration | undefined = FIRST
    const loads = loadsServedBy(() => serving)
    const page = tab()
    loads.received(page, `${PAGE}/`, 'unchecked-https')
    commit(page, `${PAGE}/`)
    serving = SECOND
    expect(loads.shown(page)?.servedBy).toEqual(FIRST)
    loads.received(page, `${PAGE}/other`, 'unchecked-https')
    commit(page, `${PAGE}/other`)
    expect(loads.shown(page)?.servedBy, 'the next page is the second row\'s').toEqual(SECOND)
  })

  it('is nobody\'s for a page no integration serves, and for one with no answer of its own', () => {
    const loads = loadsServedBy(() => FIRST)
    const page = tab()
    loads.received(page, 'https://shop.eth/', 'checked')
    commit(page, 'https://shop.eth/')
    expect(loads.shown(page)).toEqual({ origin: 'https://shop.eth', under: 'checked' })
    commit(page, `${PAGE}/`)
    expect(loads.shown(page)).toBeUndefined()
  })
})
