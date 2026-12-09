import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { feedUpdateAddress } from '../../../../../protocols/swarm/chunk.js'
import { followKept } from '../../../../../protocols/swarm/feed.js'
import type { FeedIndexStore, KeptFeedUpdates } from '../../../../../protocols/swarm/feed.js'
import { SESSION_ONLY_STORAGE } from '../../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { feedIdOf } from '../../../publisher/feed-keys.js'
import type { FeedVault } from '../../../publisher/feed-keys.js'
import { BATCH, call, fakeNode, gate, kit, SITE, stamp, uploadedBefore } from './kit.js'

const TARGET = 'cd'.repeat(32)
const OTHER_TARGET = 'ee'.repeat(32)
let dir: string
let path: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'orivon-feed-flow-'))
  path = join(dir, 'swarm-feed-keys.json')
})
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const sealedVault = (): FeedVault => createCredentialVault({ path, storage: createFakeKeyring() })

/** What the reader makes of a recorded chunk as update `index` of the feed: the reference it points at, or undefined when it refuses the chunk. */
async function readAs (owner: string, topic: string, index: bigint, chunk: Uint8Array): Promise<string | undefined> {
  const kept: KeptFeedUpdates = { recallUpdate: async () => ({ index, chunk }), rememberUpdate: () => {}, forgetUpdate: () => {} }
  const store: FeedIndexStore = { highest: () => undefined, record: () => {} }
  return (await followKept({ owner, topic }, 'partition', kept, store))?.root
}

describe('making a feed', () => {
  it('makes a sealed key, posts the feed manifest under the person\'s batch, and answers the feed\'s address', async () => {
    const k = kit({ vault: sealedVault() })
    const feed = await k.publisher.feedCreate(call(), 'site')
    expect(feed.owner).toMatch(/^[0-9a-f]{40}$/)
    expect(feed.topic).toMatch(/^[0-9a-f]{64}$/)
    expect(feed.manifest).toBe('aa'.repeat(32))
    expect(feed.sealed).toBe(true)
    expect(k.node.manifests).toEqual([{ owner: feed.owner, topic: feed.topic, batchId: BATCH }])
    expect(k.stats.reading().keys).toMatchObject({ sealed: 1 })
    expect(k.stats.reading().feedCreates).toMatchObject({ done: 1 })
  })

  it('answers the same feed for the same label without posting again, and another feed for another label', async () => {
    const k = kit({ vault: sealedVault() })
    const first = await k.publisher.feedCreate(call(), 'site')
    const again = await k.publisher.feedCreate(call(), 'site')
    expect(again).toEqual(first)
    expect(k.node.manifests).toHaveLength(1)
    expect(k.stats.reading().feedCreates).toMatchObject({ done: 1, again: 1 })
    const other = await k.publisher.feedCreate(call(), 'blog')
    expect(other.owner).not.toBe(first.owner)
    const stranger = await k.publisher.feedCreate(call({ caller: 'code:https://shop.example' }), 'site')
    expect(stranger.owner).not.toBe(first.owner)
  })

  it('says so when the key is kept for this run only', async () => {
    const k = kit({ vault: createCredentialVault({ path, storage: SESSION_ONLY_STORAGE }) })
    expect((await k.publisher.feedCreate(call(), 'site')).sealed).toBe(false)
    expect(k.stats.reading().keys).toMatchObject({ session: 1, sealed: 0 })
  })

  it('makes no key and posts nothing while there is no batch to pay for the manifest', async () => {
    const k = kit({ vault: sealedVault() })
    k.node.stampsNow = []
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Swarm package') as string })
    expect(await k.feeds.count(SITE)).toBe(0)
    expect(k.node.manifests).toHaveLength(0)
    expect(k.stats.reading().feedCreates).toMatchObject({ 'no-batch': 1 })
  })

  it('refuses a label that is not a plain name, before any key is made', async () => {
    const k = kit({ vault: sealedVault() })
    for (const label of ['', ' ', '../x', 'a b', 'a/b', '-lead', 'x'.repeat(65), 'café', 'a\nb']) {
      await expect(k.publisher.feedCreate(call(), label), JSON.stringify(label)).rejects.toMatchObject({ code: 'invalid' })
    }
    expect(await k.feeds.count(SITE)).toBe(0)
    expect(k.node.manifests).toHaveLength(0)
    expect(k.stats.reading().feedCreates).toMatchObject({ invalid: 9 })
  })

  it('answers unavailable in the node\'s words when the node cannot take a request', async () => {
    const k = kit({ vault: sealedVault() })
    k.nodeWords = 'The Swarm node is still finding peers. Try again in a moment.'
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable', message: k.nodeWords })
    expect(await k.feeds.count(SITE)).toBe(0)
  })

  it('keeps the key when the manifest could not be posted, and the next call posts it for the same feed', async () => {
    const k = kit({ vault: sealedVault() })
    k.node.manifestAnswer = async () => ({ ok: false, because: 'no-peer' })
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable' })
    expect(await k.feeds.count(SITE)).toBe(1)
    const found = await k.feeds.find(SITE, 'site')
    k.node.manifestAnswer = async () => ({ ok: true, reference: 'aa'.repeat(32) })
    const feed = await k.publisher.feedCreate(call(), 'site')
    expect(found.state === 'ok' && found.record.owner).toBe(feed.owner)
    expect(k.stats.reading().feedCreates).toMatchObject({ failed: 1, done: 1 })
  })

  it('leaves a key it cannot read as it is, and neither makes nor signs with another', async () => {
    const vault = sealedVault()
    await vault.put(feedIdOf(SITE, 'site'), '{"v":99,"future":"format"}')
    const k = kit({ vault })
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    expect(await vault.get(feedIdOf(SITE, 'site'))).toBe('{"v":99,"future":"format"}')
    expect(k.node.manifests).toHaveLength(0)
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().feedCreates).toMatchObject({ unreadable: 1 })
    expect(k.stats.reading().feedUpdates).toMatchObject({ unreadable: 1 })
  })
})

describe('updating a feed', () => {
  it('posts an update the reader accepts, signed by the host for the feed\'s owner, under the person\'s batch', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    const feed = await k.publisher.feedCreate(call(), 'site')
    const result = await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(result).toEqual({ owner: feed.owner, index: 0 })
    expect(k.node.updates).toHaveLength(1)
    const { update, batchId } = k.node.updates[0] as (typeof k.node.updates)[number]
    expect(batchId).toBe(BATCH)
    expect(update.owner).toBe(feed.owner)
    expect(update.address).toBe(feedUpdateAddress(feed.owner, feed.topic, 0n))
    expect(await readAs(feed.owner, feed.topic, 0n, update.chunk)).toBe(TARGET)
    const stamped = new DataView(update.wrapped.buffer, update.wrapped.byteOffset).getBigUint64(8, false)
    expect(stamped).toBe(BigInt(Math.floor(k.clock.now / 1000)))
  })

  it('is refused by the reader when any byte of what the host recorded changes', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    const feed = await k.publisher.feedCreate(call(), 'site')
    await k.publisher.feedUpdate(call(), 'site', TARGET)
    const chunk = (k.node.updates[0] as (typeof k.node.updates)[number]).update.chunk
    for (const at of [0, 40, 96, 100, 110, 120, 144]) {
      const changed = chunk.slice()
      changed[at] = (changed[at] as number) ^ 1
      expect(await readAs(feed.owner, feed.topic, 0n, changed), `byte ${String(at)}`).toBeUndefined()
    }
  })

  it('writes the next index each time, and the index follows after the browser restarts', async () => {
    const node = fakeNode()
    const first = kit({ vault: sealedVault(), node })
    await uploadedBefore(first, TARGET, OTHER_TARGET)
    const feed = await first.publisher.feedCreate(call(), 'site')
    expect((await first.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
    expect((await first.publisher.feedUpdate(call(), 'site', OTHER_TARGET)).index).toBe(1)
    const restarted = kit({ vault: sealedVault(), node })
    const result = await restarted.publisher.feedUpdate(call(), 'site', TARGET)
    expect(result).toEqual({ owner: feed.owner, index: 2 })
    expect(node.updates.map(({ update }) => update.address)).toEqual([0n, 1n, 2n].map((index) => feedUpdateAddress(feed.owner, feed.topic, index)))
    expect(restarted.stats.reading().indexes).toMatchObject({ kept: 1, recovered: 0 })
  })

  it('writes two updates made at once at two indexes', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    const both = await Promise.all([k.publisher.feedUpdate(call(), 'site', TARGET), k.publisher.feedUpdate(call(), 'site', OTHER_TARGET)])
    expect(both.map((each) => each.index).sort()).toEqual([0, 1])
  })

  it('asks the network where the feed ends after an update whose end is not known, and never writes over one that landed', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    const feed = await k.publisher.feedCreate(call(), 'site')
    k.node.updateAnswer = async () => ({ ok: false, because: 'unreachable' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    // The node did not answer, but the update reached the network.
    k.node.held.add(feedUpdateAddress(feed.owner, feed.topic, 0n))
    k.node.updateAnswer = async () => ({ ok: true })
    expect((await k.publisher.feedUpdate(call(), 'site', OTHER_TARGET)).index).toBe(1)
    expect(k.stats.reading().indexes).toMatchObject({ recovered: 1 })
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(2)
  })

  it('writes again at the same index after an update that did not reach the network', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    k.node.updateAnswer = async () => ({ ok: false, because: 'no-peer' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    k.node.updateAnswer = async () => ({ ok: true })
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('writes nothing while the network cannot say where the feed ends, and asks again next time', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    k.node.updateAnswer = async () => ({ ok: false, because: 'unreachable' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toBeDefined()
    k.node.updateAnswer = async () => ({ ok: true })
    k.node.existsThrows = true
    const before = k.node.updates.length
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.node.updates).toHaveLength(before)
    k.node.existsThrows = false
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('refuses a feed the caller never made, and one another site made, the same way', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call({ caller: 'code:https://shop.example' }), 'site')
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'invalid' })
    await expect(k.publisher.feedUpdate(call(), 'never-made', TARGET)).rejects.toMatchObject({ code: 'invalid' })
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().feedUpdates).toMatchObject({ invalid: 2 })
  })

  it('refuses a reference that is not 64 lowercase hexadecimal characters, and a label that is not a name', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    for (const reference of ['', 'not-a-reference', 'CD'.repeat(32), 'cd'.repeat(31), 'cd'.repeat(64), `0x${'cd'.repeat(32)}`]) {
      await expect(k.publisher.feedUpdate(call(), 'site', reference), reference).rejects.toMatchObject({ code: 'invalid' })
    }
    await expect(k.publisher.feedUpdate(call(), '../site', TARGET)).rejects.toMatchObject({ code: 'invalid' })
    expect(k.node.updates).toHaveLength(0)
  })

  it('signs and sends nothing while there is no batch, and leaves the feed\'s index where it was', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    k.node.stampsNow = [stamp({ utilization: 16 })]
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Swarm package') as string })
    expect(k.node.updates).toHaveLength(0)
    const found = await k.feeds.find(SITE, 'site')
    expect(found.state === 'ok' && found.record.pending).toBeUndefined()
    expect(found.state === 'ok' && found.record.next).toBe(0n)
    k.node.stampsNow = [stamp()]
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('stops with the call, and writes nothing, when the call ended', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET, OTHER_TARGET)
    await k.publisher.feedCreate(call(), 'site')
    const abort = new AbortController()
    const held = gate<boolean>()
    k.node.updateAnswer = async () => { abort.abort(); return await held.promise.then(() => ({ ok: false as const, because: 'unreachable' as const })) }
    const ended = k.publisher.feedUpdate(call({ signal: abort.signal }), 'site', TARGET)
    held.open(true)
    await expect(ended).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.stats.reading().feedUpdates).toMatchObject({ stopped: 1 })
  })
})

describe('the batches a site is told of', () => {
  it('are named by state, room and time, and never by an id a site could spend elsewhere', async () => {
    const k = kit()
    k.node.stampsNow = [stamp({ utilization: 4 }), stamp({ batchId: '99'.repeat(32), ttlSeconds: 3600 })]
    const listed = await k.publisher.batches(call())
    expect(listed).toHaveLength(2)
    for (const each of listed) expect(Object.keys(each).sort()).toEqual(['holds', 'secondsLeft', 'state', 'used'])
    const text = JSON.stringify(listed)
    expect(text).not.toContain(BATCH)
    expect(text).not.toContain('99'.repeat(32))
    expect(listed[0]?.used).toBeGreaterThan(0)
    expect(listed[1]?.state).toBe('nearly-expired')
  })

  it('are none when the person has bought none, and unavailable when the node cannot list them', async () => {
    const k = kit()
    k.node.stampsNow = []
    expect(await k.publisher.batches(call())).toEqual([])
    k.node.stampsOk = false
    await expect(k.publisher.batches(call())).rejects.toMatchObject({ code: 'unavailable' })
  })
})

describe('what the report keeps', () => {
  it('holds counts alone: no label, owner, topic, reference, content id or batch', async () => {
    const k = kit({ vault: sealedVault() })
    await uploadedBefore(k, TARGET)
    const feed = await k.publisher.feedCreate(call(), 'private-label')
    await k.publisher.feedUpdate(call(), 'private-label', TARGET)
    const text = JSON.stringify(k.stats.reading())
    for (const secret of ['private-label', feed.owner, feed.topic, feed.manifest, TARGET, BATCH, SITE]) expect(text).not.toContain(secret)
  })
})
