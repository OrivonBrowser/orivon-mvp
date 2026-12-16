import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { feedUpdateAddress } from '../../../../protocols/swarm/chunk.js'
import { SESSION_ONLY_STORAGE } from '../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../main/standards/model-providers/credential-vault.js'
import { NODE_WORDS } from '../own-node/words.js'
import { SwarmPublishStats } from '../stats.js'
import { targetOf } from '../target.js'
import { BATCH, CID, OWN_SHOWN, REFERENCE, SITE, call, fakeNode, kit, stamp } from './kit.js'

const TARGET = 'cd'.repeat(32)
let dir: string
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'orivon-own-node-choice-')) })
afterEach(() => { rmSync(dir, { recursive: true, force: true }) })

const sealed = (): ReturnType<typeof createCredentialVault> => createCredentialVault({ path: join(dir, 'swarm-feed-keys.json'), storage: createFakeKeyring() })

describe('which node a call goes to', () => {
  const builtin = fakeNode()
  const own = fakeNode()
  const ready = async (): Promise<string | undefined> => undefined
  const ownReady = async (): Promise<string | undefined> => 'own'

  it('is the browser\'s own node unless the person chose theirs', () => {
    expect(targetOf({ node: builtin, nodeReady: ready })).toMatchObject({ kind: 'builtin', node: builtin, network: 'swarm', shown: undefined })
    expect(targetOf({ node: builtin, nodeReady: ready, chosen: () => 'builtin', own: () => ({ node: own, ready: ownReady, shown: OWN_SHOWN }) })).toMatchObject({ kind: 'builtin', node: builtin })
  })

  it('is theirs when they chose it, keyed as another network, and shown by its address', () => {
    const target = targetOf({ node: builtin, nodeReady: ready, chosen: () => 'own', own: () => ({ node: own, ready: ownReady, shown: OWN_SHOWN }) })
    expect(target).toMatchObject({ kind: 'own', node: own, ready: ownReady, network: 'swarm-own', shown: OWN_SHOWN })
  })

  it('is never the browser\'s own node when theirs is chosen and this process cannot ask it: it says so in words', async () => {
    const target = targetOf({ node: builtin, nodeReady: ready, chosen: () => 'own', own: () => undefined })
    expect(target.kind).toBe('own')
    expect(target.node).not.toBe(builtin)
    expect(await target.ready()).toBe(NODE_WORDS.browserNodeOnly)
    expect(await target.node.stamps(new AbortController().signal)).toEqual({ ok: false })
    await expect(target.node.updateExists('00'.repeat(20), TARGET, 0n, new AbortController().signal)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.browserNodeOnly })
  })

  it('is read again for each call, so a change of choice takes effect on the next call and not in the middle of one', () => {
    let chosen: 'builtin' | 'own' = 'builtin'
    const deps = { node: builtin, nodeReady: ready, chosen: () => chosen, own: () => ({ node: own, ready: ownReady, shown: OWN_SHOWN }) }
    const first = targetOf(deps)
    chosen = 'own'
    expect(first.kind).toBe('builtin')
    expect(targetOf(deps).kind).toBe('own')
  })
})

describe('feeds through the node the person named', () => {
  it('posts the manifest to their node under their batch, and signs updates with the browser\'s key for the same feed', async () => {
    const k = kit({ vault: sealed() })
    k.chosen = 'own'
    const feed = await k.publisher.feedCreate(call(), 'site')
    expect(k.ownNode.manifests).toEqual([{ owner: feed.owner, topic: feed.topic, batchId: BATCH }])
    const result = await k.publisher.feedUpdate(call(), 'site', TARGET)
    expect(result).toEqual({ owner: feed.owner, index: 0 })
    expect(k.ownNode.updates).toHaveLength(1)
    expect(k.ownNode.updates[0]?.update.owner).toBe(feed.owner)
    expect(k.ownNode.updates[0]?.update.address).toBe(feedUpdateAddress(feed.owner, feed.topic, 0n))
    expect(k.node.manifests).toHaveLength(0)
    expect(k.node.updates).toHaveLength(0)
    expect(k.stats.reading().ownNode).toMatchObject({ feedCreates: { done: 1 }, feedUpdates: { done: 1 } })
  })

  it('is the same feed from either node: the owner and topic are the browser\'s key and the label, not the node\'s', async () => {
    const k = kit({ vault: sealed() })
    const throughBuiltin = await k.publisher.feedCreate(call(), 'site')
    k.chosen = 'own'
    const throughOwn = await k.publisher.feedCreate(call(), 'site')
    expect(throughOwn).toEqual(throughBuiltin)
    const first = await k.publisher.feedUpdate(call(), 'site', TARGET)
    k.chosen = 'builtin'
    k.node.held.add(k.ownNode.updates[0]?.update.address ?? '')
    const second = await k.publisher.feedUpdate(call(), 'site', 'ee'.repeat(32))
    expect(first.owner).toBe(second.owner)
    expect(second.index).toBe(1)
  })

  it('lists the batches of their node, in the same words as for the browser\'s own', async () => {
    const k = kit()
    k.chosen = 'own'
    k.ownNode.stampsNow = [stamp({ utilization: 4 })]
    k.node.stampsNow = []
    const listed = await k.publisher.batches(call())
    expect(listed).toHaveLength(1)
    expect(Object.keys(listed[0] ?? {}).sort()).toEqual(['holds', 'secondsLeft', 'state', 'used'])
    expect(JSON.stringify(listed)).not.toContain(BATCH)
  })

  it('tells the person to give a token when their node refuses an update, and keeps the feed\'s index where it was', async () => {
    const k = kit({ vault: sealed() })
    k.chosen = 'own'
    await k.publisher.feedCreate(call(), 'site')
    k.ownNode.updateAnswer = async () => ({ ok: false, because: 'unauthorized' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.token })
    k.ownNode.updateAnswer = async () => ({ ok: true })
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('tells the person to try again, never that their node did not answer, when its token could not be read, and keeps the feed\'s index where it was', async () => {
    const k = kit({ vault: sealed() })
    k.chosen = 'own'
    await k.publisher.feedCreate(call(), 'site')
    k.ownNode.updateAnswer = async () => ({ ok: false, because: 'token-unread' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.tokenRead })
    k.ownNode.stampsOk = false
    k.ownNode.stampsBecause = 'token-unread'
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.tokenRead })
    k.ownNode.stampsOk = true
    k.ownNode.updateAnswer = async () => ({ ok: true })
    expect((await k.publisher.feedUpdate(call(), 'site', TARGET)).index).toBe(0)
  })

  it('keeps a key held for this run only the same for either node', async () => {
    const k = kit({ vault: createCredentialVault({ path: join(dir, 'swarm-feed-keys.json'), storage: SESSION_ONLY_STORAGE }) })
    k.chosen = 'own'
    expect((await k.publisher.feedCreate(call(), 'site')).sealed).toBe(false)
  })
})

describe('what the report and the log keep of their node', () => {
  it('holds counts and fixed words only: no address, token, reference, content id or batch', async () => {
    const k = kit({ vault: sealed() })
    k.chosen = 'own'
    const feed = await k.publisher.feedCreate(call(), 'private-label')
    await k.publisher.feedUpdate(call(), 'private-label', TARGET)
    k.stats.uploaded('done', 'own')
    k.stats.checked('ok')
    k.stats.readBack('verified')
    const text = JSON.stringify(k.stats.reading())
    for (const secret of ['private-label', feed.owner, feed.topic, feed.manifest, TARGET, BATCH, SITE, CID, REFERENCE, '192.168', '1633']) expect(text).not.toContain(secret)
    expect(k.stats.reading().ownNode).toMatchObject({ chosen: 'own', lastCheck: 'ok', checks: { ok: 1 }, readBacks: { verified: 1 } })
  })

  it('writes a log line with no address, token or reference', () => {
    const lines: string[] = []
    const stats = new SwarmPublishStats((line: string) => { lines.push(line) }, () => 'own')
    stats.uploaded('done', 'own')
    stats.feedUpdated('failed', 'own')
    stats.checked('token')
    stats.readBack('mismatch')
    expect(lines).toEqual([
      '[swarm-publish] upload: done (own node)',
      '[swarm-publish] feed update: failed (own node)',
      '[swarm-publish] own node check: token',
      '[swarm-publish] read back: mismatch'
    ])
  })
})
