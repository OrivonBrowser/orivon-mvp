import { describe, expect, it, vi } from 'vitest'
import { OFFER_DONE, OFFER_FILE, OFFER_INDEX } from '../../../../integrations/host-offer-wire.js'
import type { Imported, Offered } from '../../../../integrations/host-offer-wire.js'
import { nodeMayStart } from '../../../../integrations/offer-wait.js'
import { FEED_CARRY_PATH } from '../../integration/declaration.js'
import { createMemoryStore } from '../../integration/page-store.js'
import { feedIdOf } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { createFeedCarry } from '../feed-carry.js'
import type { FeedCarry } from '../feed-carry.js'
import { importOffered } from '../import-offered.js'
import type { ImportDeps } from '../import-offered.js'
import type { SecretsApi } from '../secret.js'

const SITE = 'a1'.repeat(16)
const RECORD = JSON.stringify({ v: 1, key: '11'.repeat(32), topic: '22'.repeat(32), next: 3 })
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const secrets: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }
const FEEDS = text(JSON.stringify({ v: 1, entries: { [feedIdOf(SITE, 'main')]: Buffer.from(xor(text(RECORD))).toString('base64') } }))

interface Lent { readonly offered: Offered, readonly files: Record<string, Uint8Array>, readonly words: Imported[], answers?: number }

/** The browser's end of the offer, as the page's fetch sees it. */
function fetchOf (lent: Lent): ImportDeps['fetch'] {
  return async (input, init) => {
    const respond = (status: number, body: BodyInit | null = null): Response => new Response(body, { status })
    if (input === OFFER_INDEX) return respond(200, JSON.stringify(lent.offered))
    if (input.startsWith(OFFER_FILE)) {
      const bytes = lent.files[decodeURIComponent(input.slice(input.indexOf('=') + 1))]
      return bytes === undefined ? respond(404) : respond(200, bytes as BodyInit)
    }
    if (input === OFFER_DONE && init?.method === 'POST') {
      lent.words.push(JSON.parse(init.body ?? '{}') as Imported)
      return respond(lent.answers ?? 204)
    }
    return respond(404)
  }
}

const feedsOnly = (): Lent => ({ offered: { files: [{ path: FEED_CARRY_PATH, size: FEEDS.length }], values: {} }, files: { [FEED_CARRY_PATH]: FEEDS }, words: [] })
const withEarlier = (): Lent => ({ offered: { files: [{ path: 'postage/b.bin', size: 3 }, { path: FEED_CARRY_PATH, size: FEEDS.length }], values: {} }, files: { 'postage/b.bin': text('xyz'), [FEED_CARRY_PATH]: FEEDS }, words: [] })

/** The node's page: `feeds` is what keeps the feeds (the page's own by default), and null leaves the page with none. */
function page (feeds?: FeedCarry | null): { vault: ReturnType<typeof createPageVault>, deps: (lent: Lent) => ImportDeps } {
  const vault = createPageVault({ store: createMemoryStore(), secrets })
  return { vault, deps: (lent) => ({ fetch: fetchOf(lent), store: createMemoryStore(), secrets, keep: () => {}, forget: () => {}, ...(feeds === null ? {} : { feeds: feeds ?? createFeedCarry({ vault, secrets }) }) }) }
}

describe('the feeds an earlier version made, beside the node the browser lends the page', () => {
  it('keeps them and says so when they are all that was offered', async () => {
    const taking = page()
    const lent = feedsOnly()
    const end = await importOffered(taking.deps(lent))
    expect(end).toBe('imported')
    expect(lent.words).toEqual([{ ok: true, files: [{ path: FEED_CARRY_PATH, size: FEEDS.length }] }])
    await taking.vault.ready()
    expect(taking.vault.ids()).toEqual([feedIdOf(SITE, 'main')])
    expect(await taking.vault.get(feedIdOf(SITE, 'main'))).toBe(RECORD)
  })

  it('says it kept nothing, and lets the node start, when the feeds are all that was offered and cannot be kept', async () => {
    for (const taking of [page(createFeedCarry({ vault: createPageVault({ store: createMemoryStore(), secrets: undefined }), secrets: undefined })), page(null), page({ keep: async () => { throw new Error('the page\'s storage is full') }, undo: async () => {} })]) {
      const lent = feedsOnly()
      const end = await importOffered(taking.deps(lent))
      expect(end).toBe('none')
      expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
      expect(lent.words).toEqual([{ ok: false }])
      await taking.vault.ready()
      expect(taking.vault.ids()).toEqual([])
    }
  })

  it('says it kept nothing when the file of the feeds cannot be read from the browser', async () => {
    const taking = page()
    const lent = { ...feedsOnly(), files: {} }
    const end = await importOffered(taking.deps(lent))
    expect(end).toBe('none')
    expect(lent.words).toEqual([{ ok: false }])
  })

  it('carries the earlier node all the same when only the feeds cannot be kept, and lists only the earlier node\'s files as held', async () => {
    const taking = page(null)
    const lent = withEarlier()
    const store = createMemoryStore()
    const end = await importOffered({ ...taking.deps(lent), store })
    expect(end).toBe('imported')
    expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
    expect(lent.words).toEqual([{ ok: true, files: [{ path: 'postage/b.bin', size: 3 }] }])
    expect(new TextDecoder().decode(await store.get('postage/b.bin'))).toBe('xyz')
    expect(await store.get(FEED_CARRY_PATH)).toBeUndefined()
  })

  it('keeps both and lists both when the earlier node and the feeds are carried together', async () => {
    const taking = page()
    const lent = withEarlier()
    expect(await importOffered(taking.deps(lent))).toBe('imported')
    expect(lent.words).toEqual([{ ok: true, files: [{ path: 'postage/b.bin', size: 3 }, { path: FEED_CARRY_PATH, size: FEEDS.length }] }])
    await taking.vault.ready()
    expect(taking.vault.has(feedIdOf(SITE, 'main'))).toBe(true)
  })

  it('never confirms the file of a feed the page already holds with another key, so the browser keeps its record and the node starts', async () => {
    const left = vi.fn()
    const vault = createPageVault({ store: createMemoryStore(), secrets })
    await vault.ready()
    await vault.put(feedIdOf(SITE, 'main'), '{"v":1,"key":"44","later":true}')
    const lent = feedsOnly()
    const end = await importOffered({ ...page().deps(lent), feeds: createFeedCarry({ vault, secrets, left }) })
    expect(end).toBe('none')
    expect(nodeMayStart(end as 'none' | 'imported')).toBe(true)
    expect(lent.words).toEqual([{ ok: false }])
    expect(left).toHaveBeenCalledExactlyOnceWith(1)
    expect(await vault.get(feedIdOf(SITE, 'main'))).toBe('{"v":1,"key":"44","later":true}')
  })

  it('carries the earlier node and lists only its files when a feed was left, so the file of the feeds is not confirmed', async () => {
    const vault = createPageVault({ store: createMemoryStore(), secrets })
    await vault.ready()
    await vault.put(feedIdOf(SITE, 'main'), '{"v":1,"key":"44","later":true}')
    const lent = withEarlier()
    expect(await importOffered({ ...page().deps(lent), feeds: createFeedCarry({ vault, secrets }) })).toBe('imported')
    expect(lent.words).toEqual([{ ok: true, files: [{ path: 'postage/b.bin', size: 3 }] }])
  })

  it('keeps the feeds with the rest when the browser answers the word with an error, since it may have let go of them', async () => {
    const taking = page()
    const lent = { ...withEarlier(), answers: 500 }
    const store = createMemoryStore()
    expect(await importOffered({ ...taking.deps(lent), store })).toBe('failed')
    await taking.vault.ready()
    expect(taking.vault.ids()).toEqual([feedIdOf(SITE, 'main')])
    expect(await store.keys()).toContain('postage/b.bin')
  })
})
