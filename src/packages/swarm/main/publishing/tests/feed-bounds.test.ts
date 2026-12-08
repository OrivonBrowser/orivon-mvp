import { describe, expect, it } from 'vitest'
import { callerHash, DAY_MS, MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../../../publisher/feed-limits.js'
import type { FeedVault } from '../../../publisher/feed-keys.js'
import { BATCH, call, fakeNode, kit, SITE, stamp, uploadedBefore } from './kit.js'
import type { Kit } from './kit.js'

const TARGET = 'cd'.repeat(32)
const OTHER_SITE = 'code:https://shop.example'

/** A vault whose secrets outlive the publisher but never touch a disk: a bound is reached after dozens of writes, and each write to the real file costs a disk sync. The records on disk are proven in `feed-limits.test.ts`. */
const memoryVault = (): FeedVault => {
  const kept = new Map<string, string>()
  return {
    put: async (id, secret) => { kept.set(id, secret); return await Promise.resolve(true) },
    get: async (id) => await Promise.resolve(kept.get(id)),
    has: (id) => kept.has(id),
    remove: async (id) => { kept.delete(id); await Promise.resolve() },
    ids: () => [...kept.keys()],
    persistent: async () => await Promise.resolve(true)
  }
}

/** A kit whose caller has a feed, one manifest already counted, and the target uploaded, so every update that follows is one write. */
async function withFeed (options: Parameters<typeof kit>[0] = {}): Promise<Kit> {
  const k = kit({ vault: memoryVault(), ...options })
  await uploadedBefore(k, TARGET)
  await k.publisher.feedCreate(call(), 'site')
  return k
}

/** Updates the feed until `writes` writes have been counted in all, the manifest being the first. */
async function spendTo (k: Kit, writes: number): Promise<void> {
  for (let i = 1; i < writes; i += 1) await k.publisher.feedUpdate(call(), 'site', TARGET)
}

describe('how often a site may write to its feeds', () => {
  it('stamps nothing past the bound: the update after it is refused in words that name the bound, and the node sees no post', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    expect(k.node.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining(`${String(MAX_FEED_WRITES_PER_DAY)} times`) as string })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
    expect(k.stats.reading().feedUpdates).toMatchObject({ done: MAX_FEED_WRITES_PER_DAY - 1, bounded: 2 })
  })

  it('does not move the feed\'s index or mark an update pending when it refuses, so the next day it writes where it left off', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    const found = await k.feeds.find(SITE, 'site')
    expect(found.state === 'ok' && [found.record.next, found.record.pending]).toEqual([BigInt(MAX_FEED_WRITES_PER_DAY - 1), undefined])
    k.clock.now += DAY_MS
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('counts the manifest of a feed as one of the writes', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY - 1)
    expect(await k.publisher.feedUpdate(call(), 'site', TARGET)).toMatchObject({ index: MAX_FEED_WRITES_PER_DAY - 2 })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('is each site\'s own: another site is not held back by it', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    await k.feeds.noteUploaded(OTHER_SITE, TARGET)
    await k.publisher.feedCreate(call({ caller: OTHER_SITE }), 'site')
    expect((await k.publisher.feedUpdate(call({ caller: OTHER_SITE }), 'site', TARGET)).index).toBe(0)
  })

  it('is each batch\'s own: a batch bought after the bound was reached takes writes again', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    k.node.stampsNow = [stamp({ batchId: '99'.repeat(32) })]
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('stays reached after a restart', async () => {
    const node = fakeNode()
    const k = await withFeed({ node })
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    const restarted = kit({ vault: k.vault, node })
    await expect(restarted.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('times') as string })
    expect(node.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('counts a write that did not reach the network, because it may have', async () => {
    const k = await withFeed()
    k.node.updateAnswer = async () => ({ ok: false, because: 'no-peer' })
    for (let i = 1; i < MAX_FEED_WRITES_PER_DAY; i += 1) await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    k.node.updateAnswer = async () => ({ ok: true })
    const before = k.node.updates.length
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ message: expect.stringContaining('times') as string })
    expect(k.node.updates).toHaveLength(before)
  })

  it('counts the updates made at once as many as they are', async () => {
    const k = await withFeed()
    const ended = await Promise.allSettled(Array.from({ length: MAX_FEED_WRITES_PER_DAY + 4 }, async () => await k.publisher.feedUpdate(call(), 'site', TARGET)))
    expect(ended.filter((each) => each.status === 'fulfilled')).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
    expect(k.node.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('stamps nothing while the count cannot be read, and leaves it as it is', async () => {
    const vault = memoryVault()
    await vault.put(`fb-${callerHash(SITE)}`, 'a count from a later version')
    const k = kit({ vault })
    await uploadedBefore(k, TARGET)
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('cannot read') as string })
    expect(k.node.manifests).toHaveLength(0)
    expect(await vault.get(`fb-${callerHash(SITE)}`)).toBe('a count from a later version')
    expect(k.stats.reading().feedCreates).toMatchObject({ unreadable: 1 })
  })

  it('stamps nothing while the count cannot be kept', async () => {
    const vault = memoryVault()
    const k = kit({ vault: { ...vault, put: async (id, secret) => id.startsWith('fb-') ? false : await vault.put(id, secret) } })
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('could not keep') as string })
    expect(k.node.manifests).toHaveLength(0)
    expect(k.stats.reading().feedCreates).toMatchObject({ failed: 1 })
  })

  it('holds for the batch the person named as it does for the browser\'s own', async () => {
    const k = await withFeed()
    k.chosen = 'own'
    k.ownNode.stampsNow = [stamp()]
    await k.publisher.feedCreate(call(), 'blog')
    await uploadedBefore(k, TARGET)
    for (let i = 2; i < MAX_FEED_WRITES_PER_DAY; i += 1) await k.publisher.feedUpdate(call(), 'blog', TARGET)
    await expect(k.publisher.feedUpdate(call(), 'blog', TARGET)).rejects.toMatchObject({ message: expect.stringContaining('times') as string })
    expect(k.ownNode.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 2)
    expect(k.stats.reading().ownNode.feedUpdates).toMatchObject({ bounded: 1 })
  })
})

describe('how many feeds a site may have', () => {
  async function fill (k: Kit): Promise<void> {
    for (let i = 0; i < MAX_FEEDS_PER_CALLER; i += 1) await k.publisher.feedCreate(call(), `feed-${String(i)}`)
  }

  it('makes no feed past the bound: no key, no manifest, in words that name the bound', async () => {
    const k = kit({ vault: memoryVault() })
    await fill(k)
    expect(k.node.manifests).toHaveLength(MAX_FEEDS_PER_CALLER)
    await expect(k.publisher.feedCreate(call(), 'one-more')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining(`${String(MAX_FEEDS_PER_CALLER)} Swarm feeds`) as string })
    expect(k.node.manifests).toHaveLength(MAX_FEEDS_PER_CALLER)
    expect(await k.feeds.count(SITE)).toBe(MAX_FEEDS_PER_CALLER)
    expect((await k.feeds.find(SITE, 'one-more')).state).toBe('none')
    expect(k.stats.reading().feedCreates).toMatchObject({ done: MAX_FEEDS_PER_CALLER, bounded: 1 })
  })

  it('still answers a feed it has, and another site makes its own', async () => {
    const k = kit({ vault: memoryVault() })
    await fill(k)
    expect(await k.publisher.feedCreate(call(), 'feed-0')).toMatchObject({ manifest: 'aa'.repeat(32) })
    expect(await k.publisher.feedCreate(call({ caller: OTHER_SITE }), 'feed-0')).toMatchObject({ manifest: 'aa'.repeat(32) })
    expect(k.stats.reading().feedCreates).toMatchObject({ again: 1, done: MAX_FEEDS_PER_CALLER + 1 })
  })

  it('is not passed by feeds made at once', async () => {
    const k = kit({ vault: memoryVault() })
    const ended = await Promise.allSettled(Array.from({ length: MAX_FEEDS_PER_CALLER + 3 }, async (_, i) => await k.publisher.feedCreate(call(), `feed-${String(i)}`)))
    expect(ended.filter((each) => each.status === 'fulfilled')).toHaveLength(MAX_FEEDS_PER_CALLER)
    expect(k.node.manifests).toHaveLength(MAX_FEEDS_PER_CALLER)
    expect(k.stats.reading().feedCreates).toMatchObject({ done: MAX_FEEDS_PER_CALLER, bounded: 3 })
  })

  it('leaves the batch it would have used with all its room: nothing is stamped on it', async () => {
    const k = kit({ vault: memoryVault() })
    await fill(k)
    const manifests = k.node.manifests.length
    await expect(k.publisher.feedCreate(call(), 'one-more')).rejects.toBeDefined()
    expect(k.node.manifests).toHaveLength(manifests)
    expect(k.node.updates).toHaveLength(0)
    expect(k.node.manifests.every((each) => each.batchId === BATCH)).toBe(true)
  })
})
