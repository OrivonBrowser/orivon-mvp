import { EventEmitter } from 'node:events'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ContentAddress } from '../../../broker/policy/pin.js'
import type { SiteProvenance } from '../../../protocols/verifier-host/protocol.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'

beforeEach(() => { routeDomains('eth') })
afterEach(() => { routeNothing() })

const SHOP = 'https://shop.eth'
const OTHER = 'https://other.eth'
type Page = EventEmitter & { readonly session: object, readonly id: number, gone: boolean, isDestroyed: () => boolean }

const live = new Map<number, Page>()
vi.mock('electron', () => ({ webContents: { fromId: (id: number) => live.get(id) } }))
const provenance = vi.fn<(origin: string) => Promise<SiteProvenance | null>>()
vi.mock('../verifier-subsystem.js', () => ({ siteProvenance: (origin: string) => provenance(origin) }))

const { loadedAsNamed, loadedUnderOrigin, pinnedFromProvenName, onPlainHttp } = await import('../loaded-under-origin.js')
const { documentLoads, uncheckedHttpsIn } = await import('../document-loads-store.js')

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

describe('onPlainHttp: whether a page about to use a grant came over plain HTTP', () => {
  it('is true for the tab whose document a plain HTTP server served, and for another tab of the session that shows the origin, which the mount behind both is shared by', () => {
    const plain = open(`${SHOP}/`, 'unchecked-http')
    const sibling = open(`${SHOP}/other`, 'checked')
    expect(onPlainHttp(SHOP, plain.id)).toBe(true)
    expect(onPlainHttp(SHOP, sibling.id)).toBe(true)
  })

  it('is false for a session that shows no such document, another origin, a tab with no record, no tab, or a tab that is gone', () => {
    const plain = open(`${SHOP}/`, 'unchecked-http')
    const apart = open(`${SHOP}/`, 'checked', {})
    const bare = open(`${SHOP}/`, undefined)
    expect(onPlainHttp(SHOP, apart.id), 'a session of its own').toBe(false)
    expect(onPlainHttp(OTHER, plain.id)).toBe(false)
    expect(onPlainHttp(SHOP, undefined)).toBe(false)
    expect(onPlainHttp(SHOP, 9999)).toBe(false)
    expect(onPlainHttp(SHOP, bare.id), 'a sibling of the plain tab, which has no record of its own').toBe(true)
    plain.gone = true
    plain.emit('destroyed')
    expect(onPlainHttp(SHOP, plain.id)).toBe(false)
    expect(onPlainHttp(SHOP, bare.id), 'the plain tab is gone, so its session shows none').toBe(false)
  })

  it('is false once the tab commits a document that was checked', () => {
    const asking = open(`${SHOP}/`, 'unchecked-http')
    asking.emit('did-start-navigation', { isMainFrame: true, isSameDocument: false })
    documentLoads.received(asking as never, `${SHOP}/`, 'checked')
    asking.emit('did-navigate', {}, `${SHOP}/`)
    expect(onPlainHttp(SHOP, asking.id)).toBe(false)
  })
})

describe('uncheckedHttpsIn: whether a tab\'s own document came over HTTPS with nothing checking it', () => {
  it('is true for the tab\'s own document at that origin alone, never for a sibling tab, another origin or a plain HTTP document', () => {
    const server = open(`${SHOP}/`, 'unchecked-https')
    const sibling = open(`${SHOP}/other`, 'checked')
    const plain = open(`${SHOP}/plain`, 'unchecked-http')
    expect(uncheckedHttpsIn(server as never, SHOP)).toBe(true)
    expect(uncheckedHttpsIn(server as never, OTHER)).toBe(false)
    expect(uncheckedHttpsIn(sibling as never, SHOP), 'a sibling tab\'s document decides nothing').toBe(false)
    expect(uncheckedHttpsIn(plain as never, SHOP)).toBe(false)
    expect(uncheckedHttpsIn(open(`${SHOP}/`, undefined) as never, SHOP), 'no record').toBe(false)
  })
})

describe('loadedUnderOrigin: a page whose bytes the word of an installed reader checked', () => {
  const by = (id: string) => ({ pointers: [], servedFrom: { source: 'ipfs', checks: 'verified', checkedBy: { id, name: 'Mynet reader' } } }) as unknown as SiteProvenance

  it('loads under checked by that word, whichever reader it is', async () => {
    provenance.mockResolvedValue(by('https://reader.example#reader@ipfs'))
    expect(await loadedUnderOrigin(SHOP)).toBe('checked')
    provenance.mockResolvedValue(by('https://swarmer.example#swarmer@bzz'))
    expect(await loadedUnderOrigin(SHOP)).toBe('checked')
  })

  it('keeps a page its own web server sent as the waiver, and records one an integration served as checked', async () => {
    provenance.mockResolvedValue({ pointers: [], servedFrom: { source: 'https', checks: 'unchecked' } } as unknown as SiteProvenance)
    const plain = open(`${SHOP}/`, 'unchecked-https')
    expect(await loadedUnderOrigin(SHOP, plain.id)).toBe('unchecked-https')
    provenance.mockResolvedValue({ pointers: [], servedFrom: { source: 'ipfs', checks: 'unchecked' } } as unknown as SiteProvenance)
    expect(await loadedUnderOrigin(SHOP, plain.id)).toBe('checked')
    provenance.mockResolvedValue(null)
    expect(await loadedUnderOrigin(SHOP, plain.id)).toBe('unchecked-https')
  })
})

const NO_PIN = async (): Promise<boolean> => false

describe('loadedAsNamed: whether the page is the one its name leads to', () => {
  const hop = (proven: boolean): unknown => ({ step: 'contenthash', provenance: { via: 'integration', provider: 'names', proven } })
  const served = (source: string, checks: string, proven = true): SiteProvenance => ({ pointers: [hop(proven)], servedFrom: { source, checks } }) as unknown as SiteProvenance

  it.each<[string, SiteProvenance | null, boolean]>([
    ['files an integration read, under a proven name', served('https://reader.example#node', 'unchecked'), true],
    ['files checked against hashes, under a proven name', served('ipfs', 'verified'), true],
    ['the same under a name a node only said', served('https://reader.example#node', 'unchecked', false), false],
    ['a web server the name gave', served('https', 'unchecked'), false],
    ['nothing served', null, false]
  ])('for %s', async (_what, mount, named) => {
    provenance.mockResolvedValue(mount)
    expect(await loadedAsNamed(SHOP, undefined, NO_PIN)).toBe(named)
    expect(await loadedAsNamed(SHOP, open(`${OTHER}/`, 'checked').id, NO_PIN)).toBe(named)
  })

  it('is no for a document that came over plain HTTP whatever the mount says, and for a site the verifier does not serve', async () => {
    provenance.mockResolvedValue(served('ipfs', 'verified'))
    expect(await loadedAsNamed(SHOP, open(`${SHOP}/`, 'unchecked-http').id, NO_PIN)).toBe(false)
    expect(await loadedAsNamed('https://shop.example', undefined, NO_PIN)).toBe(false)
  })

  it('is what the pin says once the verifier has forgotten the mount, for a page it did not serve', async () => {
    provenance.mockResolvedValue(null)
    const pinned = async (): Promise<boolean> => true
    expect(await loadedAsNamed(SHOP, open(`${SHOP}/`, undefined).id, pinned)).toBe(true)
    expect(await loadedAsNamed(SHOP, open(`${SHOP}/`, 'unchecked-https').id, pinned)).toBe(false)
    provenance.mockResolvedValue(served('https', 'unchecked'))
    expect(await loadedAsNamed(SHOP, undefined, pinned)).toBe(false)
  })

  it('takes a pin whose name was proven, or was given by none, and no other', () => {
    const pin = { identity: 'cid:x', type: 'ipfs', via: 'key', pointersVerified: false } as unknown as ContentAddress
    expect(pinnedFromProvenName({ ...pin, resolver: { provider: 'names', proven: true } })).toBe(true)
    expect(pinnedFromProvenName({ ...pin, resolver: { provider: 'names', proven: false } })).toBe(false)
    expect(pinnedFromProvenName({ ...pin, answeredBy: { id: 'n', provider: 'node', proven: false } })).toBe(false)
    expect(pinnedFromProvenName(undefined)).toBe(false)
  })
})
