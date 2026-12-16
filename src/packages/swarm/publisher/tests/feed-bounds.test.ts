import { describe, expect, it } from 'vitest'
import { callerHash, DAY_MS, MAX_FEED_WRITES_PER_DAY, MAX_FEEDS_PER_CALLER } from '../feed-limits.js'
import type { FeedVault } from '../feed-keys.js'
import { READ_REFUSED } from '../words.js'
import { BATCH, call, fakeNode, kit, SITE, stamp } from './kit.js'
import type { Kit } from './kit.js'

const TARGET = 'cd'.repeat(32)
const OTHER_SITE = 'code:https://shop.example'

/** A vault whose secrets outlive the publisher but never touch a disk: a bound is reached after dozens of writes, and each write to the real file costs a disk sync. The records on disk are proven in `feed-limits.test.ts`. */
const memoryVault = (): FeedVault => {
  const kept = new Map<string, string>()
  return {
    put: async (id, secret) => { kept.set(id, secret); return await Promise.resolve(true) },
    get: async (id) => await Promise.resolve(kept.get(id)),
    read: async (id) => await Promise.resolve(kept.has(id) ? { state: 'ok', secret: kept.get(id) ?? '' } : { state: 'none' }),
    has: (id) => kept.has(id),
    remove: async (id) => { kept.delete(id); await Promise.resolve() },
    ids: () => [...kept.keys()],
    persistent: async () => await Promise.resolve(true)
  }
}

/** A kit whose caller has a feed, one manifest already counted, and the target uploaded, so every update that follows is one write. */
async function withFeed (options: Parameters<typeof kit>[0] = {}): Promise<Kit> {
  const k = kit({ vault: memoryVault(), ...options })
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
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining(`${String(MAX_FEED_WRITES_PER_DAY)} times`) as string })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit' })
    expect(k.node.updates).toHaveLength(MAX_FEED_WRITES_PER_DAY - 1)
    expect(k.stats.reading().feedUpdates).toMatchObject({ done: MAX_FEED_WRITES_PER_DAY - 1, bounded: 2 })
  })

  it('does not move the feed\'s index or mark an update pending when it refuses, so the next day it writes where it left off', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit' })
    const found = await k.feeds.find(SITE, 'site')
    expect(found.state === 'ok' && [found.record.next, found.record.pending]).toEqual([BigInt(MAX_FEED_WRITES_PER_DAY - 1), undefined])
    k.clock.now += DAY_MS
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('counts the manifest of a feed as one of the writes', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY - 1)
    expect(await k.publisher.feedUpdate(call(), 'site', TARGET)).toMatchObject({ index: MAX_FEED_WRITES_PER_DAY - 2 })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit' })
  })

  it('is each site\'s own: another site is not held back by it', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit' })
    await k.publisher.feedCreate(call({ caller: OTHER_SITE }), 'site')
    expect((await k.publisher.feedUpdate(call({ caller: OTHER_SITE }), 'site', TARGET)).index).toBe(0)
  })

  it('is each batch\'s own: a batch bought after the bound was reached takes writes again', async () => {
    const k = await withFeed()
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit' })
    k.node.stampsNow = [stamp({ batchId: '99'.repeat(32) })]
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(MAX_FEED_WRITES_PER_DAY - 1)
  })

  it('stays reached after a restart', async () => {
    const node = fakeNode()
    const k = await withFeed({ node })
    await spendTo(k, MAX_FEED_WRITES_PER_DAY)
    const restarted = kit({ vault: k.vault, node })
    await expect(restarted.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('times') as string })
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
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('cannot read') as string })
    expect(k.node.manifests).toHaveLength(0)
    expect(await vault.get(`fb-${callerHash(SITE)}`)).toBe('a count from a later version')
    expect(k.stats.reading().feedCreates).toMatchObject({ unreadable: 1 })
  })

  /** A vault the browser refuses the reads of the ids `refusing` names while `refused.now` is set, as it does a page that asks too much at once. */
  const refusingVault = (refusing: (id: string) => boolean): { vault: FeedVault, refused: { now: boolean } } => {
    const inner = memoryVault()
    const refused = { now: false }
    const vault: FeedVault = {
      ...inner,
      read: async (id) => {
        if (refused.now && refusing(id)) return { state: 'refused' }
        const secret = await inner.get(id)
        return secret === undefined ? { state: inner.has(id) ? 'unreadable' : 'none' } : { state: 'ok', secret }
      }
    }
    return { vault, refused }
  }

  it('tells a refused read of the feed\'s key as refused, and neither replaces the key nor calls it another version\'s', async () => {
    const { vault, refused } = refusingVault((id) => id.startsWith('fk-'))
    const k = kit({ vault })
    await k.publisher.feedCreate(call(), 'site')
    const kept = await vault.get([...vault.ids()].find((id) => id.startsWith('fk-')) ?? '')
    refused.now = true
    const told: unknown[] = []
    for (const refusal of [k.publisher.feedCreate(call(), 'again'), k.publisher.feedUpdate(call(), 'site', TARGET)]) told.push(await refusal.then(() => undefined, (error: unknown) => error))
    for (const error of told) {
      expect(error).toMatchObject({ code: 'limit', message: READ_REFUSED })
      expect((error as Error).message).not.toContain('another Orivon version')
    }
    expect(k.node.updates).toHaveLength(0)
    // Counted as what it is, apart from the bounds a site may reach.
    expect(k.stats.reading().feedUpdates).toMatchObject({ refused: 1, bounded: 0 })
    expect(k.stats.reading().feedCreates).toMatchObject({ refused: 1, bounded: 0 })
    refused.now = false
    expect(await vault.get([...vault.ids()].find((id) => id.startsWith('fk-')) ?? '')).toBe(kept)
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).resolves.toMatchObject({ index: 0 })
  })

  it('tells a refused read of the site\'s count as refused and stamps nothing, as it does a count it cannot read only when that is what it is', async () => {
    const { vault, refused } = refusingVault((id) => id.startsWith('fb-'))
    const k = await withFeed({ vault })
    refused.now = true
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'limit', message: READ_REFUSED })
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().feedUpdates).toMatchObject({ refused: 1, bounded: 0 })
    refused.now = false
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).resolves.toMatchObject({ index: 0 })
  })

  /** The words of a key that could not be kept or a count that could not be noted, which a refused read must never be told as when the record was kept. */
  const NOT_TOLD = ['could not keep', 'could not note', 'another Orivon version']

  it('tells a read refused right after the key was kept as refused, and the key stands: it is not called one that could not be kept', async () => {
    const { vault: inner, refused } = refusingVault((id) => id.startsWith('fk-'))
    // The browser stops answering reads of the keys the moment one was put, as it does when its budget for calls is spent by a burst.
    const vault: FeedVault = { ...inner, put: async (id, secret) => { const kept = await inner.put(id, secret); if (id.startsWith('fk-')) refused.now = true; return kept } }
    const k = kit({ vault })
    const told = await k.publisher.feedCreate(call(), 'site').then(() => undefined, (error: unknown) => error)
    expect(told).toMatchObject({ code: 'unavailable', message: READ_REFUSED })
    for (const words of NOT_TOLD) expect((told as Error).message).not.toContain(words)
    expect(k.stats.reading().feedCreates).toMatchObject({ refused: 1, failed: 0 })
    const id = [...vault.ids()].find((one) => one.startsWith('fk-')) ?? ''
    expect(vault.has(id)).toBe(true)
    refused.now = false
    const stands = await k.feeds.find(SITE, 'site')
    expect(stands.state).toBe('ok')
    // The same call finds the key it made and posts the manifest again: nothing was lost.
    await expect(k.publisher.feedCreate(call(), 'site')).resolves.toMatchObject({ manifest: 'aa'.repeat(32), owner: stands.state === 'ok' ? stands.record.owner : '' })
    expect(await k.feeds.count(SITE)).toBe(1)
  })

  it('tells a read refused after the update was posted as refused, not as progress that could not be noted, and the next update goes on from the network', async () => {
    const { vault, refused } = refusingVault((id) => id.startsWith('fk-'))
    const k = await withFeed({ vault })
    // The browser's budget runs out as the node answers: the record cannot be read to move its index.
    k.node.updateAnswer = async () => { refused.now = true; return { ok: true } }
    const told = await k.publisher.feedUpdate(call(), 'site', TARGET).then(() => undefined, (error: unknown) => error)
    expect(told).toMatchObject({ code: 'unavailable', message: READ_REFUSED })
    for (const words of NOT_TOLD) expect((told as Error).message).not.toContain(words)
    expect(k.node.updates).toHaveLength(1)
    expect(k.stats.reading().feedUpdates).toMatchObject({ refused: 1, failed: 0 })
    refused.now = false
    k.node.updateAnswer = async () => ({ ok: true })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).resolves.toMatchObject({ index: 1 })
  })

  it('tells a read refused when the update is about to be written as refused, and writes nothing', async () => {
    const inner = memoryVault()
    // The third read of the key in an update is the one that marks the index pending, after the two that find the feed.
    let reads = 0
    let armed = false
    const vault: FeedVault = {
      ...inner,
      read: async (id) => {
        if (armed && id.startsWith('fk-')) { reads += 1; if (reads === 3) return { state: 'refused' } }
        const secret = await inner.get(id)
        return secret === undefined ? { state: inner.has(id) ? 'unreadable' : 'none' } : { state: 'ok', secret }
      }
    }
    const k = await withFeed({ vault })
    armed = true
    const told = await k.publisher.feedUpdate(call(), 'site', TARGET).then(() => undefined, (error: unknown) => error)
    expect(told).toMatchObject({ code: 'limit', message: READ_REFUSED })
    expect(reads).toBe(3)
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().feedUpdates).toMatchObject({ refused: 1, failed: 0, bounded: 0 })
    armed = false
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).resolves.toMatchObject({ index: 0 })
  })

  it('stamps nothing while the count cannot be kept', async () => {
    const vault = memoryVault()
    const k = kit({ vault: { ...vault, put: async (id, secret) => id.startsWith('fb-') ? false : await vault.put(id, secret) } })
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining('could not keep') as string })
    expect(k.node.manifests).toHaveLength(0)
    expect(k.stats.reading().feedCreates).toMatchObject({ failed: 1 })
  })

  it('holds for the batch the person named as it does for the browser\'s own', async () => {
    const k = await withFeed()
    k.chosen = 'own'
    k.ownNode.stampsNow = [stamp()]
    await k.publisher.feedCreate(call(), 'blog')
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
    await expect(k.publisher.feedCreate(call(), 'one-more')).rejects.toMatchObject({ code: 'limit', message: expect.stringContaining(`the most it may, ${String(MAX_FEEDS_PER_CALLER)}`) as string })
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
