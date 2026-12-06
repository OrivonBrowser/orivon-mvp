import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ipfsClaims } from '../../../packages/ipfs/integration/tests/host-world.test-helpers.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { routeDomains, routeNothing } from '../../../protocols/tests/name-router.test-helpers.js'
import { BookmarkStore } from '../bookmarks.js'
import { defaultBookmarks, defaultBookmarksWhenServed, DEFAULT_BOOKMARKS } from '../../default-profile/default-profile.js'
import { sanitizeBrowserUrl } from '../local-file-input.js'
import { randomId } from '../bookmark-tree.js'

const REAL_DEFAULT_PROFILE = join(import.meta.dirname, '../../../../resources/default-profile')

let dir: string
let file: string
beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'bookmarks-first-launch-'))
  file = join(dir, 'bookmarks.json')
  // The default bar names `.eth` sites by `ipfs://`: the address is kept at the name's own origin while the IPFS package claims the scheme and a name resolver of `.eth` is on the integration path.
  BUILTIN_ADDRESSES.claimSchemes(ipfsClaims())
  routeDomains('eth')
})
afterEach(async () => { await rm(dir, { recursive: true, force: true }); BUILTIN_ADDRESSES.claimSchemes([]); routeNothing() })

const seed = [{ kind: 'url' as const, title: 'One', url: 'https://one.example/' }, { kind: 'url' as const, title: 'Two', url: 'https://two.example/' }]
const storeWith = (firstLaunch?: () => typeof seed): BookmarkStore => new BookmarkStore(file, randomId, Date.now, firstLaunch)

describe('the bookmarks a new profile starts with', () => {
  it('are put in the bar, in order, when there is no file, and are written down at once', async () => {
    const store = storeWith(() => seed)
    await store.load()
    expect(store.getAll().map((page) => page.title)).toEqual(['One', 'Two'])
    expect(store.children('bar').map((node) => node.title)).toEqual(['One', 'Two'])
    await store.flushPendingWrite()
    expect(await readFile(file, 'utf8')).toContain('two.example')
  })

  it('are not put back once the person removed them, even when nothing is left', async () => {
    const first = storeWith(() => seed)
    await first.load()
    first.remove(first.children('bar').map((node) => node.id))
    await first.flushPendingWrite()

    const second = storeWith(() => seed)
    await second.load()
    expect(second.getAll()).toEqual([])
  })

  it('are not added to a file that is there but cannot be read as bookmarks', async () => {
    await writeFile(file, '{ this is not json')
    const supplier = vi.fn(() => seed)
    const store = storeWith(supplier)
    await store.load()
    expect(supplier).not.toHaveBeenCalled()
    expect(store.getAll()).toEqual([])
  })

  it('leave a store with no supplier empty, as before', async () => {
    const store = storeWith()
    await store.load()
    expect(store.getAll()).toEqual([])
  })

  it('keep the five defaults, in order, each with an icon, through the store', async () => {
    const store = new BookmarkStore(file, randomId, Date.now, () => defaultBookmarks(REAL_DEFAULT_PROFILE))
    await store.load()
    const pages = store.getAll()
    expect(pages.map((page) => page.title)).toEqual(DEFAULT_BOOKMARKS.map((entry) => entry.title))
    // The store keeps an address in the form its page is served from: an ipfs:// name is the https:// origin of that name.
    expect(pages.map((page) => page.url)).toEqual([
      'https://app.uniswap.org/', 'https://jamescarnley.eth/', 'https://ensinterviews.eth/', 'https://web3compass.net/', 'https://vitalik.eth/'
    ])
    for (const page of pages) expect(page.favicon, page.title).toMatch(/^data:image\/png;base64,/)
  })

  describe('when the packets that serve the `ipfs://` addresses are added after the store began to load', () => {
    const KEPT = ['https://app.uniswap.org/', 'https://jamescarnley.eth/', 'https://ensinterviews.eth/', 'https://web3compass.net/', 'https://vitalik.eth/']
    const served = (url: string): boolean => sanitizeBrowserUrl(url) !== null
    const later = async (ms: number, then: () => void): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }); then() }

    it('are kept, all five in order, once the IPFS package has claimed its scheme: the store waits for the claim', async () => {
      BUILTIN_ADDRESSES.claimSchemes([])
      const store = new BookmarkStore(file, randomId, Date.now, () => defaultBookmarksWhenServed(REAL_DEFAULT_PROFILE, served, 5000, 5))
      const loading = store.load()
      await later(60, () => { BUILTIN_ADDRESSES.claimSchemes(ipfsClaims()) })
      await loading
      expect(store.getAll().map((page) => page.url)).toEqual(KEPT)
    })

    it('that are never served in time are left out, and the rest are kept: the start goes on', async () => {
      BUILTIN_ADDRESSES.claimSchemes([])
      const store = new BookmarkStore(file, randomId, Date.now, () => defaultBookmarksWhenServed(REAL_DEFAULT_PROFILE, served, 40, 5))
      await store.load()
      expect(store.getAll().map((page) => page.url)).toEqual(['https://app.uniswap.org/', 'https://web3compass.net/'])
    })
  })
})
