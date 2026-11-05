import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'

const SHOP = 'https://shop.eth'
const OTHER = 'https://other.eth'
type Page = EventEmitter & { readonly session: object, readonly id: number, gone: boolean, isDestroyed: () => boolean }

const live = new Map<number, Page>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => live.get(id) } }))
const provenance = vi.fn<(origin: string) => Promise<SiteProvenance | null>>()
vi.mock('../verifier-subsystem.js', () => ({ siteProvenance: (origin: string) => provenance(origin) }))

const { loadedUnderOrigin } = await import('../loaded-under-origin.js')
const { documentLoads } = await import('../document-loads-store.js')

const CHECKED = { pointers: [], servedFrom: { source: 'ipfs', checks: 'verified' } } as unknown as SiteProvenance
const PLAIN_HTTP = { pointers: [], servedFrom: { source: 'http', checks: 'unprotected' } } as unknown as SiteProvenance

let nextId = 1
const SESSION = {}
function open (url: string, word: 'checked' | 'unchecked-https' | 'unchecked-http' | undefined, session: object = SESSION): Page {
  const page = Object.assign(new EventEmitter(), { session, id: nextId++, gone: false, isDestroyed: () => page.gone }) as Page
  live.set(page.id, page)
  if (word !== undefined) {
    documentLoads.received(page as never, url, word)
    page.emit('did-navigate', {}, url)
  }
  return page
}

beforeEach(() => { provenance.mockReset() })
afterEach(() => {
  for (const page of live.values()) page.emit('destroyed')
  live.clear()
})

describe('loadedUnderOrigin: how the page a grant is given on was loaded', () => {
  it('is what the document the asking tab shows was served as when that was a plain HTTP server, whatever the mount the site holds says now', async () => {
    provenance.mockResolvedValue(CHECKED)
    const asking = open(`${SHOP}/`, 'unchecked-http')
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('unchecked-http')
  })

  it('is what the asking tab\'s own document was served as, even when another tab of the same session shows a document of the origin that a plain HTTP server served', async () => {
    provenance.mockResolvedValue(PLAIN_HTTP)
    open(`${SHOP}/`, 'unchecked-http')
    const asking = open(`${SHOP}/other`, 'checked')
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('checked')
  })

  it('is read from the mount for a tab with no record, which is how a page is read that the verifier did not label', async () => {
    const asking = open(`${SHOP}/`, undefined)
    provenance.mockResolvedValue(CHECKED)
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('checked')
    provenance.mockResolvedValue(PLAIN_HTTP)
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('unchecked-http')
  })

  it('is read from the mount when no tab is named, or the named tab is gone', async () => {
    open(`${SHOP}/`, 'unchecked-http')
    provenance.mockResolvedValue(CHECKED)
    expect(await loadedUnderOrigin(SHOP)).toBe('checked')
    expect(await loadedUnderOrigin(SHOP, 9999)).toBe('checked')
    const closed = open(`${SHOP}/`, 'unchecked-http')
    closed.gone = true
    expect(await loadedUnderOrigin(SHOP, closed.id)).toBe('checked')
  })

  it('is read from the mount when the asking tab shows a document of another origin', async () => {
    provenance.mockResolvedValue(CHECKED)
    open(`${OTHER}/`, 'unchecked-http')
    open(`${SHOP}/`, 'unchecked-http', {})
    const asking = open(`${SHOP}/`, 'checked')
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('checked')
  })

  it('is no longer unchecked-http once the tab commits a document that was checked', async () => {
    provenance.mockResolvedValue(CHECKED)
    const asking = open(`${SHOP}/`, 'unchecked-http')
    asking.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    documentLoads.received(asking as never, `${SHOP}/`, 'checked')
    asking.emit('did-navigate', {}, `${SHOP}/`)
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBe('checked')
  })

  it('records no load for a site the verifier does not serve, whichever tab asks', async () => {
    const asking = open('https://example.com/', 'unchecked-http')
    expect(await loadedUnderOrigin('https://example.com', asking.id)).toBeUndefined()
    expect(provenance).not.toHaveBeenCalled()
  })

  it('records no load for a mount that is not there and a tab that has no record', async () => {
    provenance.mockResolvedValue(null)
    const asking = open(`${SHOP}/`, undefined)
    expect(await loadedUnderOrigin(SHOP, asking.id)).toBeUndefined()
  })
})
