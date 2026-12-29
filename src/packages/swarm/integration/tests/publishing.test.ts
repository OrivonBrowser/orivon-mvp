import { describe, expect, it, vi } from 'vitest'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import type { NodeApi } from '../../publisher/node-api.js'
import { createFeedFlow } from '../../publisher/feed-flow.js'
import { createFeedKeys } from '../../publisher/feed-keys.js'
import { createPageVault } from '../../publisher/page-vault.js'
import { SwarmPublishStats } from '../../publisher/stats.js'
import { fakeNode } from '../../publisher/tests/kit.js'
import { useErrorMakers } from '../../publisher/words.js'
import type { SecretsApi } from '../../node/secret.js'
import { createMemoryStore } from '../page-store.js'
import { NO_SITE_WORDS, createPublishing } from '../publishing.js'
import type { PublishingDeps } from '../publishing.js'

useErrorMakers({ refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }), unavailable: (words) => Object.assign(new Error(words), { code: 'unavailable' }) })

const REFERENCE = 'cd'.repeat(32)
const SITE_A = 'a1'.repeat(16)
const SITE_B = 'b2'.repeat(16)
const context = (ms = 15_000, siteId?: string): IntegrationCallContext => ({ depth: 1, deadlineAt: Date.now() + ms, signal: new AbortController().signal, ...(siteId === undefined ? {} : { siteId }) } as unknown as IntegrationCallContext)
const BATCH = { batchId: 'ab'.repeat(32), usable: true, propagating: false, exists: true, depth: 22, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * 86_400 }

const xor = (bytes: Uint8Array): Uint8Array => bytes.map((byte) => byte ^ 0x5a)
const keyring: SecretsApi = { available: async () => true, encrypt: async (plain) => xor(plain), decrypt: async (sealed) => xor(sealed) }

/** The feeds' own flow over a fake node and a page vault, with nothing else stubbed: `settled` and the node are the test's. */
function feedsOf (over: { vault?: ReturnType<typeof createPageVault>, node?: ReturnType<typeof fakeNode> } = {}): { feeds: ReturnType<typeof createFeedKeys>, flow: ReturnType<typeof createFeedFlow>, vault: ReturnType<typeof createPageVault>, node: ReturnType<typeof fakeNode> } {
  const vault = over.vault ?? createPageVault({ store: createMemoryStore(), secrets: keyring })
  const node = over.node ?? fakeNode()
  const feeds = createFeedKeys(vault)
  const flow = createFeedFlow({ node, nodeReady: async () => undefined, feeds, stats: new SwarmPublishStats(() => {}, () => 'builtin'), now: Date.now }, () => {})
  return { feeds, flow, vault, node }
}

function publishing (over: { stamps?: NodeApi['stamps'], ensure?: () => Promise<unknown>, chosen?: PublishingDeps['chosen'], flow?: PublishingDeps['feeds'], settled?: () => Promise<void> } = {}): ReturnType<typeof createPublishing> {
  const node = { stamps: over.stamps ?? (async () => ({ ok: true, stamps: [BATCH] })) } as unknown as NodeApi
  return createPublishing({
    staging: {} as PublishingDeps['staging'], flow: {} as PublishingDeps['flow'], node, ...(over.chosen === undefined ? {} : { chosen: over.chosen }),
    ensure: over.ensure ?? (async () => {}), touch: () => {}, now: Date.now,
    feeds: over.flow ?? feedsOf().flow, settled: over.settled ?? (async () => {})
  })
}

describe('the feeds of SWARM_0_4, kept under the id of the site the call serves', () => {
  it('refuses a label or a reference that is no label or reference', async () => {
    const page = publishing()
    await expect(page.feedCreate(context(15_000, SITE_A), 'not a label!')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedCreate(context(15_000, SITE_A), 7)).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(15_000, SITE_A), 'not a label!', REFERENCE)).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(15_000, SITE_A), 'site', 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(15_000, SITE_A), 'site', REFERENCE.toUpperCase())).rejects.toMatchObject({ code: 'invalid' })
  })

  it('refuses a wrong argument as invalid before it looks for a site or waits for the feeds, for a call that serves none and for one whose feeds cannot be read yet', async () => {
    const { flow, vault } = feedsOf()
    const settled = vi.fn(async () => { throw Object.assign(new Error('The earlier feeds are still being moved in.'), { code: 'unavailable' }) })
    const read = vi.spyOn(vault, 'get')
    const page = publishing({ flow, settled })
    for (const call of [context(), context(15_000, SITE_A)]) {
      await expect(page.feedCreate(call, 'not a label!')).rejects.toMatchObject({ code: 'invalid' })
      await expect(page.feedCreate(call, 7)).rejects.toMatchObject({ code: 'invalid' })
      await expect(page.feedUpdate(call, 'not a label!', REFERENCE)).rejects.toMatchObject({ code: 'invalid' })
      await expect(page.feedUpdate(call, 'site', 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    }
    expect(settled).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(vault.ids()).toEqual([])
  })

  it('counts a wrong argument of a site\'s call in the report\'s feed counts, which a call that serves no site is not counted in', async () => {
    const vault = createPageVault({ store: createMemoryStore(), secrets: keyring })
    const stats = new SwarmPublishStats(() => {}, () => 'builtin')
    const flow = createFeedFlow({ node: fakeNode(), nodeReady: async () => undefined, feeds: createFeedKeys(vault), stats, now: Date.now }, () => {})
    const page = publishing({ flow })
    await expect(page.feedCreate(context(), 'not a label!')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedCreate(context(15_000, SITE_A), 'not a label!')).rejects.toMatchObject({ code: 'invalid' })
    await expect(page.feedUpdate(context(15_000, SITE_A), 'site', 'not a reference')).rejects.toMatchObject({ code: 'invalid' })
    expect(stats.reading().feedCreates).toMatchObject({ invalid: 1 })
    expect(stats.reading().feedUpdates).toMatchObject({ invalid: 1 })
  })

  it('makes a feed for a site and answers the same feed to it again, with the manifest posted once', async () => {
    const { flow, node } = feedsOf()
    const page = publishing({ flow })
    const made = await page.feedCreate(context(15_000, SITE_A), 'site.main')
    expect(made).toMatchObject({ owner: expect.stringMatching(/^[0-9a-f]{40}$/) as string, sealed: true })
    expect(await page.feedCreate(context(15_000, SITE_A), 'site.main')).toEqual(made)
    expect(node.manifests).toHaveLength(1)
    expect(await page.feedUpdate(context(15_000, SITE_A), 'site.main', REFERENCE)).toEqual({ owner: made.owner, index: 0 })
  })

  it('keeps each site\'s feeds to itself: the same label is another feed for another id, and a feed one id made cannot be updated by another', async () => {
    const { flow, node } = feedsOf()
    const page = publishing({ flow })
    const first = await page.feedCreate(context(15_000, SITE_A), 'site.main')
    const other = await page.feedCreate(context(15_000, SITE_B), 'site.main')
    expect(other.owner).not.toBe(first.owner)
    expect(node.manifests).toHaveLength(2)
    const onlyA = await page.feedCreate(context(15_000, SITE_A), 'only-a')
    await expect(page.feedUpdate(context(15_000, SITE_B), 'only-a', REFERENCE)).rejects.toMatchObject({ code: 'invalid' })
    expect(node.updates).toHaveLength(0)
    expect(await page.feedUpdate(context(15_000, SITE_A), 'only-a', REFERENCE)).toEqual({ owner: onlyA.owner, index: 0 })
  })

  it('finds a feed again for the same id after the page starts over on the same vault, as after a Clear of the site\'s data, which tells the page no id', async () => {
    const { vault, node } = feedsOf()
    const before = publishing({ flow: feedsOf({ vault, node }).flow })
    const made = await before.feedCreate(context(15_000, SITE_A), 'site.main')
    await before.feedUpdate(context(15_000, SITE_A), 'site.main', REFERENCE)
    const after = publishing({ flow: feedsOf({ vault, node }).flow })
    expect(await after.feedCreate(context(15_000, SITE_A), 'site.main')).toEqual(made)
    expect(node.manifests).toHaveLength(1)
    expect(await after.feedUpdate(context(15_000, SITE_A), 'site.main', REFERENCE)).toEqual({ owner: made.owner, index: 1 })
  })

  it('answers a call that serves no site as unavailable in words, reads nothing and waits for nothing, for a create and for an update', async () => {
    const { flow, vault, node } = feedsOf()
    const settled = vi.fn(async () => {})
    const read = vi.spyOn(vault, 'get')
    const page = publishing({ flow, settled })
    await expect(page.feedCreate(context(), 'site.main')).rejects.toMatchObject({ code: 'unavailable', message: NO_SITE_WORDS })
    await expect(page.feedUpdate(context(), 'site.main', REFERENCE)).rejects.toMatchObject({ code: 'unavailable', message: NO_SITE_WORDS })
    expect(settled).not.toHaveBeenCalled()
    expect(read).not.toHaveBeenCalled()
    expect(vault.ids()).toEqual([])
    expect(node.manifests).toHaveLength(0)
  })

  it('reads no record and makes no key while what the feeds are kept in is not settled, and says why in the words the page gives', async () => {
    const { flow, vault, node } = feedsOf()
    const read = vi.spyOn(vault, 'get')
    const page = publishing({ flow, settled: async () => { throw Object.assign(new Error('The earlier feeds are still being moved in.'), { code: 'unavailable' }) } })
    await expect(page.feedCreate(context(15_000, SITE_A), 'site.main')).rejects.toMatchObject({ code: 'unavailable', message: 'The earlier feeds are still being moved in.' })
    await expect(page.feedUpdate(context(15_000, SITE_A), 'site.main', REFERENCE)).rejects.toMatchObject({ code: 'unavailable', message: 'The earlier feeds are still being moved in.' })
    expect(read).not.toHaveBeenCalled()
    expect(vault.ids()).toEqual([])
    expect(node.manifests).toHaveLength(0)
    expect(node.updates).toHaveLength(0)
  })
})

describe('the batches the node lists', () => {
  it('lists what the node holds, as the state, the room, the part used and the time left, with no batch number', async () => {
    const listed = await publishing().batches(context())
    expect(listed).toEqual([{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: 30 * 86_400 }])
    expect(JSON.stringify(listed)).not.toContain(BATCH.batchId)
  })

  it('answers none, and not a refusal, when the node cannot start, cannot be asked or says nothing it can read', async () => {
    expect(await publishing({ ensure: async () => { throw new Error('the node could not start') } }).batches(context())).toEqual([])
    expect(await publishing({ stamps: async () => ({ ok: false }) }).batches(context())).toEqual([])
    expect(await publishing({ stamps: async () => { throw new Error('closed') } }).batches(context())).toEqual([])
  })

  it('answers none when the node has not answered by the time the call must be answered', async () => {
    vi.useFakeTimers()
    try {
      const waiting = publishing({ ensure: async () => await new Promise(() => {}) }).batches(context(15_000))
      await vi.advanceTimersByTimeAsync(10_001)
      expect(await waiting).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('the batches follow the node the person chose', () => {
  const OWN_BATCH = { ...BATCH, batchId: 'ef'.repeat(32), utilization: 1, ttlSeconds: 7 * 86_400 }
  const own = (stamps: NodeApi['stamps']): PublishingDeps['chosen'] => () => ({ kind: 'own', handle: { kind: 'own', node: { stamps } as unknown as NodeApi, ready: async () => undefined } })

  it('lists the stamps of the node of their own, and neither wakes nor asks the browser\'s node', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const ensure = vi.fn(async () => {})
    const page = publishing({ stamps: browser, ensure, chosen: own(async () => ({ ok: true, stamps: [OWN_BATCH] })) })
    const listed = await page.batches(context()) as Array<{ secondsLeft: number }>
    expect(listed).toHaveLength(1)
    expect(listed[0]?.secondsLeft).toBe(7 * 86_400)
    expect(ensure).not.toHaveBeenCalled()
    expect(browser).not.toHaveBeenCalled()
  })

  it('answers none while they name no node, and never falls back to the browser\'s node for the list', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const ensure = vi.fn(async () => {})
    const page = publishing({ stamps: browser, ensure, chosen: () => ({ kind: 'own', handle: undefined }) })
    expect(await page.batches(context())).toEqual([])
    expect(ensure).not.toHaveBeenCalled()
    expect(browser).not.toHaveBeenCalled()
  })

  it('answers none when their node cannot be asked, still without the browser\'s node', async () => {
    const browser = vi.fn(async () => ({ ok: true as const, stamps: [BATCH] }))
    const page = publishing({ stamps: browser, chosen: own(async () => ({ ok: false, because: 'unauthorized' })) })
    expect(await page.batches(context())).toEqual([])
    expect(browser).not.toHaveBeenCalled()
  })

  it('lists the browser\'s node when they chose it', async () => {
    const ensure = vi.fn(async () => {})
    const page = publishing({ ensure, chosen: () => ({ kind: 'builtin', handle: undefined }) })
    expect(await page.batches(context())).toEqual([{ state: 'usable', holds: expect.any(Number), used: 0, secondsLeft: 30 * 86_400 }])
    expect(ensure).toHaveBeenCalledTimes(1)
  })
})
