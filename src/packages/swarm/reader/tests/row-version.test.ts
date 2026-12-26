// What the Swarm row says of the version a mount reads: the update it resolved, under an identity that stays the feed's, and that a newer update has been found once a look kept one.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { referenceCid } from '../../library/reference.js'
import { A, TEST_KEY, TOPIC, fakeSwarm } from '../../library/tests/swarm.test-helpers.js'
import { buildFeedManifest, buildSite, legacyUpdate, ownerOf, signFeedUpdate } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { memoryFeedIndexes } from '../feed-indexes.js'
import { createKeptStore } from '../kept-chunks.js'
import { createSwarmRow } from '../row.js'

const context = (): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {} }) as unknown as IntegrationCallContext
const SPACE = 'space-one'
let made = 0

interface Mounted { readonly mountId: string, readonly identity: string, readonly version: string }

async function feed () {
  const store = new Map<string, Uint8Array>()
  const feedRoot = buildFeedManifest({ owner: ownerOf(TEST_KEY), topic: TOPIC }, store)
  const roots: string[] = []
  const publish = async (index: number): Promise<void> => {
    const root = buildSite({ 'index.html': `update ${String(index)}` }, store)
    roots.push(root)
    const signed = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index, wrapped: legacyUpdate(root, BigInt(index)) })
    store.set(signed.address, signed.chunk)
  }
  await publish(0)
  const kept = createKeptStore(`swarm-row-version-${String(++made)}`)
  const row = createSwarmRow({ fetch: fakeSwarm(store).fetch, feedIndexes: memoryFeedIndexes(), endpoint: A, kept, limits: { chunkTimeoutMs: 150, feedGuessTimeoutMs: 20, hedgeDelayMs: 10, feedCheckTimeoutMs: 150 } })
  return { store, feedRoot, roots, publish, kept, row }
}

describe('the Swarm row naming the version of a mount', () => {
  it('answers the update a feed resolved as the version, under the identity of the feed, and the same version for the same update', async () => {
    const { feedRoot, roots, kept, row } = await feed()
    const first = await row.mount(context(), 'bzz', referenceCid(feedRoot), SPACE) as Mounted
    expect(first).toMatchObject({ identity: `cid:${referenceCid(feedRoot)}`, version: referenceCid(roots[0]!), problem: null })
    await kept.settled()
    const again = await row.mount(context(), 'bzz', referenceCid(feedRoot), SPACE) as Mounted
    expect(again.version).toBe(first.version)
    expect(again.mountId).not.toBe(first.mountId)
  })

  it('answers the address\'s own reference as the version of a site that is no feed', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': '<h1>home</h1>' }, store)
    const row = createSwarmRow({ fetch: fakeSwarm(store).fetch, feedIndexes: memoryFeedIndexes(), endpoint: A })
    expect(await row.mount(context(), 'bzz', referenceCid(root), SPACE)).toMatchObject({ identity: `cid:${referenceCid(root)}`, version: referenceCid(root) })
  })

  it('redirects a folder that has an index page to its slash form, keeping the query, and serves a file and the slash form as they are', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': 'home', 'guide/index.html': '<h1>guide</h1>', 'guide/style.css': 'a{}' }, store)
    const row = createSwarmRow({ fetch: fakeSwarm(store).fetch, feedIndexes: memoryFeedIndexes(), endpoint: A })
    const mounted = await row.mount(context(), 'bzz', referenceCid(root), SPACE) as Mounted
    expect(await row.read(context(), mounted.mountId, '/guide', 'x=1', 0, 1000)).toMatchObject({ status: 301, headers: [{ name: 'location', value: '/guide/?x=1' }] })
    for (const path of ['/', '/guide/', '/guide/index.html', '/guide/style.css']) expect(await row.read(context(), mounted.mountId, path, '', 0, 1000)).toMatchObject({ status: 200 })
  })

  it('says newer on the reads of a mount once a look found a newer update, keeps its own version, and answers the newer one at the next mount under the same identity', async () => {
    const { feedRoot, roots, publish, kept, row } = await feed()
    const cid = referenceCid(feedRoot)
    const first = await row.mount(context(), 'bzz', cid, SPACE) as Mounted
    expect(await row.read(context(), first.mountId, '/index.html', '', 0, 1_048_576)).not.toHaveProperty('newer')
    await kept.settled()
    await publish(1)

    const second = await row.mount(context(), 'bzz', cid, SPACE) as Mounted
    expect(second.version).toBe(referenceCid(roots[0]!))
    await vi.waitFor(async () => { expect(await row.read(context(), second.mountId, '/index.html', '', 0, 1_048_576)).toMatchObject({ status: 200, newer: true }) })
    expect(second.version).toBe(referenceCid(roots[0]!))

    await kept.settled()
    const third = await row.mount(context(), 'bzz', cid, SPACE) as Mounted
    expect(third).toMatchObject({ identity: second.identity, version: referenceCid(roots[1]!) })
    expect(third.version).not.toBe(second.version)
    expect(await row.read(context(), third.mountId, '/index.html', '', 0, 1_048_576)).not.toHaveProperty('newer')
  })
})
