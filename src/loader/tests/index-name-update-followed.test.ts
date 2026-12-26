import { describe, expect, it } from 'vitest'
import type { ContentAddress, ContentRead } from '../../broker/policy/pin.js'
import { CONTENT_ROOT_HEADER, CONTENT_VERSION_HEADER } from '../fetch/content-root.js'
import type { Fetch } from '../fetch/bundle.js'
import { createLoader } from '../index.js'
import type { LoadContext } from '../index.js'
import { MANIFEST_URL, ORIGIN, PUBLIC_RESOLVER, manifestJson, memoryStorage, stubFetch, utf8 } from './test-helpers.js'
import type { MemoryStorage } from './test-helpers.js'

// An installed app at an address whose content moves while the address stays the same (a feed): the address is a pointer, so the update check compares the content it
// points to now (`ContentAddress.version`) with the one the pin was installed at, and a moved feed is offered as a moved name is. A fixed address is read as it always was.

const NO_GRANTS: LoadContext = { grantedPatterns: {}, versionFloor: '0.0.0', acknowledgedRollbackVersion: undefined }
const FEED = `bah5acgza${'a'.repeat(52)}`
const U1 = `bah5acgza${'b'.repeat(52)}`
const U2 = `bah5acgza${'c'.repeat(52)}`
const U3 = `bah5acgza${'d'.repeat(52)}`
const FIXED = 'bafybeiczdb3ssfsyyhhgvxwrkkqndv45umiz6vov46l4hvxukyolejbcgi'
const NEXT_FIXED = 'bafybeifnx3u22ngv4ygpnj32qkwzrpgizw4i7e3swp4v6am5piiih3ude4'
const MINUTE = 60_000
const SECOND = 1_000

/** The feed's address, followed to the update `version`: the identity is the feed's whichever update it is at. */
const feedAt = (version: string): ContentAddress => ({ identity: `cid:${FEED}`, type: 'bzz', via: 'content', pointersVerified: true, followed: true, version })
const FIXED_CONTENT: ContentAddress = { identity: `cid:${FIXED}`, type: 'ipfs', via: 'content', block: 20_000_000, pointersVerified: true }

interface Seen { readonly url: string, readonly root: string | undefined, readonly version: string | undefined }

function site (html: string, manifest: Record<string, unknown> = {}): { fetch: Fetch, seen: Seen[] } {
  const inner = stubFetch({ [MANIFEST_URL]: { body: utf8(manifestJson(manifest)) }, [`${ORIGIN}/index.html`]: { body: utf8(html) } })
  const seen: Seen[] = []
  return { seen, fetch: async (url, pinned, signal, headers) => { seen.push({ url, root: headers?.[CONTENT_ROOT_HEADER], version: headers?.[CONTENT_VERSION_HEADER] }); return await inner(url, pinned, signal, headers) } }
}

function loaderOver (storage: MemoryStorage, fetch: Fetch, address: () => ContentRead, clock: { now: number } = { now: 1_700_000_000_000 }): ReturnType<typeof createLoader> {
  return createLoader({ fetch, storage, now: () => clock.now, resolve: PUBLIC_RESOLVER, updateCheckIntervalMs: 60 * MINUTE, contentAddress: async () => address() })
}

async function installedAt (storage: MemoryStorage, content: ContentAddress): Promise<void> {
  expect((await loaderOver(storage, site('<!doctype html>v1').fetch, () => content).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
}

describe('createLoader: an installed app at a feed address', () => {
  it('keeps the update it was installed at on its pin, beside the mark that it follows the feed', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    expect((await loaderOver(storage, site('').fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))
  })

  it('offers a moved feed as an update named by the content it points to now, read from the new manifest alone through the feed\'s own root', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    const result = await loaderOver(storage, next.fetch, () => feedAt(U2)).load(ORIGIN, NO_GRANTS)
    expect(result).toMatchObject({ outcome: 'update-available', canonicalOrigin: ORIGIN, fromCid: U1, toCid: U2, pointersVerified: true, manifest: { version: '1.0.1' } })
    expect(next.seen).toEqual([{ url: MANIFEST_URL, root: FEED, version: U2 }])
    expect((await loaderOver(storage, next.fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))
  })

  it('offers nothing for a feed that did not move, and asks for nothing', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const again = site('<!doctype html>v1')
    const loader = loaderOver(storage, again.fetch, () => feedAt(U1))
    expect(await loader.load(ORIGIN, NO_GRANTS)).toEqual({ outcome: 'up-to-date', canonicalOrigin: ORIGIN, atPinnedContent: true })
    expect(again.seen).toEqual([])
  })

  it('costs one proof of the feed while an offer stays open, makes a new offer for the next update, and withdraws it when the feed is back at the update installed', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const clock = { now: 1_700_000_000_000 }
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    let at = feedAt(U2)
    const loader = loaderOver(storage, next.fetch, () => at, clock)
    expect(await loader.load(ORIGIN, NO_GRANTS)).toMatchObject({ outcome: 'update-available', toCid: U2 })
    const requests = next.seen.length
    expect(requests).toBeGreaterThan(0)

    clock.now += 30 * SECOND
    expect(await loader.load(ORIGIN, NO_GRANTS)).toMatchObject({ outcome: 'update-available', fromCid: U1, toCid: U2 })
    expect(next.seen).toHaveLength(requests)

    clock.now += 30 * SECOND
    at = feedAt(U3)
    expect(await loader.load(ORIGIN, NO_GRANTS)).toMatchObject({ outcome: 'update-available', fromCid: U1, toCid: U3 })
    expect(next.seen.length).toBeGreaterThan(requests)

    clock.now += 30 * SECOND
    at = feedAt(U1)
    expect(await loader.load(ORIGIN, NO_GRANTS)).toEqual({ outcome: 'up-to-date', canonicalOrigin: ORIGIN, atPinnedContent: true })
  })

  it('moves the pin silently to the update when the same files are republished, and reads the feed as unmoved from then on', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const same = site('<!doctype html>v1')
    expect((await loaderOver(storage, same.fetch, () => feedAt(U2)).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
    expect((await loaderOver(storage, same.fetch, () => feedAt(U2)).pinFor(ORIGIN))?.content).toEqual(feedAt(U2))
    const later = site('<!doctype html>v1')
    expect(await loaderOver(storage, later.fetch, () => feedAt(U2)).load(ORIGIN, NO_GRANTS)).toEqual({ outcome: 'up-to-date', canonicalOrigin: ORIGIN, atPinnedContent: true })
    expect(later.seen).toEqual([])
  })

  it('applies the offered update through the feed\'s own root, and is refused with no request once the feed has moved again', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v1')
    const applied = await loaderOver(storage, next.fetch, () => feedAt(U2)).applyUpdate(ORIGIN, U2, NO_GRANTS)
    expect(applied.outcome).toBe('installed')
    expect(next.seen.length).toBeGreaterThan(0)
    expect(next.seen.every((request) => request.root === FEED)).toBe(true)
    expect((await loaderOver(storage, next.fetch, () => feedAt(U2)).pinFor(ORIGIN))?.content).toEqual(feedAt(U2))

    const moved = site('<!doctype html>v3', { version: '1.0.2' })
    const refused = await loaderOver(storage, moved.fetch, () => feedAt(U3)).applyUpdate(ORIGIN, U2, NO_GRANTS)
    expect(refused).toMatchObject({ outcome: 'rejected', movedAgain: true })
    expect(moved.seen).toEqual([])
  })

  it('names an offer of a moved feed as one of followed content, with the content id the reader named for a score, only when it named one', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    const named = await loaderOver(storage, next.fetch, () => ({ ...feedAt(U2), scored: U2 })).load(ORIGIN, NO_GRANTS)
    expect(named).toMatchObject({ outcome: 'update-available', followed: true, scored: U2 })
    const unnamed = await loaderOver(storage, next.fetch, () => feedAt(U2)).load(ORIGIN, NO_GRANTS)
    expect(unnamed).toMatchObject({ outcome: 'update-available', followed: true })
    expect(unnamed).not.toHaveProperty('scored')
  })

  it('refuses the offered update as moved again, installs nothing and keeps the pin, when the feed moves on while the files are fetched', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v3', { version: '1.0.2' })
    let reads = 0
    const refused = await loaderOver(storage, next.fetch, () => feedAt(++reads === 1 ? U2 : U3)).applyUpdate(ORIGIN, U2, NO_GRANTS)
    expect(refused).toMatchObject({ outcome: 'rejected', movedAgain: true })
    expect(next.seen.length).toBeGreaterThan(0)
    expect(reads).toBe(2)
    expect((await loaderOver(storage, next.fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))
  })

  it('installs the offered update when the feed still stands at it once the files are in hand, and keeps nothing of the content id a score is asked under on the pin', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v1')
    expect((await loaderOver(storage, next.fetch, () => ({ ...feedAt(U2), scored: U2 })).applyUpdate(ORIGIN, U2, NO_GRANTS)).outcome).toBe('installed')
    expect((await loaderOver(storage, next.fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U2))
  })

  it('does not move the pin silently over the same files when the feed has moved on since, and offers the update it was read at', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    let reads = 0
    const result = await loaderOver(storage, site('<!doctype html>v1').fetch, () => feedAt(++reads === 1 ? U2 : U3)).load(ORIGIN, NO_GRANTS)
    expect(result).toMatchObject({ outcome: 'update-available', fromCid: U1, toCid: U2 })
    expect((await loaderOver(storage, site('').fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))
  })

  it('cannot tell a pin that holds no update from a moved feed, so it reads the feed once: the same files take the update, other files are offered', async () => {
    const { version: _none, ...unversioned } = feedAt(U1)
    const same = memoryStorage()
    await installedAt(same, unversioned)
    expect((await loaderOver(same, site('').fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(unversioned)
    expect((await loaderOver(same, site('<!doctype html>v1').fetch, () => feedAt(U1)).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
    expect((await loaderOver(same, site('').fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))

    const other = memoryStorage()
    await installedAt(other, unversioned)
    expect(await loaderOver(other, site('<!doctype html>v2', { version: '1.0.1' }).fetch, () => feedAt(U1)).load(ORIGIN, NO_GRANTS)).toMatchObject({ outcome: 'update-available', fromCid: FEED, toCid: U1 })
  })

  it('reads a pin of the same address that was not marked followed once as well, and marks it', async () => {
    const storage = memoryStorage()
    const { followed: _no, version: _none, ...fixed } = feedAt(U1)
    await installedAt(storage, fixed)
    expect((await loaderOver(storage, site('<!doctype html>v1').fetch, () => feedAt(U1)).load(ORIGIN, NO_GRANTS)).outcome).toBe('installed')
    expect((await loaderOver(storage, site('').fetch, () => feedAt(U1)).pinFor(ORIGIN))?.content).toEqual(feedAt(U1))
  })
})

describe('createLoader: an installed app at a fixed address', () => {
  it('is read by the content the address names, as it always was: unmoved asks for nothing, moved is an offer named by the new content id', async () => {
    const storage = memoryStorage()
    await installedAt(storage, FIXED_CONTENT)
    const again = site('<!doctype html>v1')
    expect(await loaderOver(storage, again.fetch, () => FIXED_CONTENT).load(ORIGIN, NO_GRANTS)).toEqual({ outcome: 'up-to-date', canonicalOrigin: ORIGIN, atPinnedContent: true })
    expect(again.seen).toEqual([])
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    expect(await loaderOver(storage, next.fetch, () => ({ ...FIXED_CONTENT, identity: `cid:${NEXT_FIXED}` })).load(ORIGIN, NO_GRANTS)).toMatchObject({ outcome: 'update-available', fromCid: FIXED, toCid: NEXT_FIXED })
    expect(next.seen).toEqual([{ url: MANIFEST_URL, root: NEXT_FIXED }])
  })

  it('names the version it was offered, or said yes to, on every request of the download', async () => {
    const storage = memoryStorage()
    await installedAt(storage, feedAt(U1))
    const next = site('<!doctype html>v2', { version: '1.0.1' })
    await loaderOver(storage, next.fetch, () => feedAt(U2)).applyUpdate(ORIGIN, U2, NO_GRANTS)
    expect(next.seen.length).toBeGreaterThan(1)
    for (const request of next.seen) expect(request).toMatchObject({ root: FEED, version: U2 })
  })
})
