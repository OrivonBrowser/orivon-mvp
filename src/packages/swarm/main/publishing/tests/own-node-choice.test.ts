import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { feedUpdateAddress } from '../../../../../protocols/swarm/chunk.js'
import { SESSION_ONLY_STORAGE } from '../../../../../main/keyring/seed-store.js'
import { createFakeKeyring } from '../../../../../main/passwords/dev-password-storage.js'
import { createCredentialVault } from '../../../../../main/standards/model-providers/credential-vault.js'
import { NODE_WORDS } from '../../../publisher/own-node/words.js'
import { SwarmPublishStats } from '../../../publisher/stats.js'
import { targetOf } from '../../../publisher/target.js'
import { BATCH, CID, OWN_SHOWN, REFERENCE, SITE, call, fakeNode, kit, stamp, uploadedBefore } from './kit.js'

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

describe('uploading through the node the person named', () => {
  it('sends the folder to their node under their batch, and nothing to the browser\'s own', async () => {
    const k = kit()
    k.chosen = 'own'
    k.ownNode.stampsNow = [stamp({ batchId: '77'.repeat(32) })]
    expect(await k.publisher.upload(call(), CID)).toEqual({ verdict: 'ok', reference: REFERENCE, bytes: 17, files: 2 })
    expect(k.node.uploads).toHaveLength(0)
    expect(k.ownNode.uploads).toHaveLength(1)
    expect(k.ownNode.uploads[0]?.batchId).toBe('77'.repeat(32))
    expect(k.ownNode.uploads[0]?.files?.map((file) => file.path).sort()).toEqual(['css/site.css', 'index.html'])
  })

  it('keeps the same order: owned, ready, room, scan, the yes, then the upload, each refusal sending nothing to either node', async () => {
    const notOwned = kit()
    notOwned.chosen = 'own'
    await expect(notOwned.publisher.upload(call(), 'bafkreibm6jg3ux5qumhcn2b3flc3tyu6dmlb4xa7u5bf44yegnrjhc4yeq')).rejects.toMatchObject({ code: 'invalid' })
    const notReady = kit()
    notReady.chosen = 'own'
    notReady.ownWords = NODE_WORDS.notReady
    await expect(notReady.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.notReady })
    expect(notReady.checked).toHaveLength(0)
    const noRoom = kit()
    noRoom.chosen = 'own'
    noRoom.ownNode.stampsNow = [stamp({ utilization: 16 })]
    await expect(noRoom.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(noRoom.checked).toHaveLength(0)
    const refused = kit()
    refused.chosen = 'own'
    refused.verdict = { ok: false, answer: 'dismissed', findings: [] }
    expect(await refused.publisher.upload(call(), CID)).toEqual({ verdict: 'dismissed' })
    const declined = kit()
    declined.chosen = 'own'
    declined.answer = 1
    for (const each of [notOwned, notReady, noRoom, refused, declined]) {
      expect(each.node.uploads).toHaveLength(0)
      expect(each.ownNode.uploads).toHaveLength(0)
    }
  })

  it('asks the person on a sheet that names their node, with the address as it may be shown', async () => {
    const k = kit()
    k.chosen = 'own'
    await k.publisher.upload(call(), CID)
    const sheet = k.asked.find((spec) => spec.kind === 'consent')
    expect(sheet?.message).toMatch(/through your own Swarm node/)
    expect(sheet?.message).toMatch(/storage on your node/)
    expect(sheet?.message).toContain(`through your own Swarm node at ${OWN_SHOWN}`)
    expect((sheet?.facts ?? []).some((fact) => /cannot be taken back/.test(fact))).toBe(true)
  })

  it('leaves the sheet for the browser\'s own node as it was, with no mention of another node', async () => {
    const k = kit()
    await k.publisher.upload(call(), CID)
    const sheet = k.asked.find((spec) => spec.kind === 'consent')
    expect(sheet?.message).not.toMatch(/your own Swarm node/)
    expect(sheet?.message).not.toContain(OWN_SHOWN)
  })

  it('keeps the yes for their node apart from the yes for the browser\'s own, and from IPFS', async () => {
    const k = kit()
    await k.publisher.upload(call(), CID)
    expect(k.yes.has(SITE, CID, 0, 'swarm')).toBe(true)
    expect(k.yes.has(SITE, CID, 0, 'swarm-own')).toBe(false)
    k.chosen = 'own'
    await k.publisher.upload(call(), CID)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(2)
    expect(k.yes.has(SITE, CID, 0, 'swarm-own')).toBe(true)
    k.clock.now += 11 * 60_000
    await k.publisher.upload(call(), CID)
    expect(k.asked.filter((spec) => spec.kind === 'consent')).toHaveLength(2)
    expect(k.ownNode.uploads).toHaveLength(2)
  })

  it('rechecks the batch on their node after the yes: one that filled meanwhile sends nothing', async () => {
    const k = kit()
    k.chosen = 'own'
    const original = k.asked.push.bind(k.asked)
    k.asked.push = (...specs) => { original(...specs); k.ownNode.stampsNow = [stamp({ utilization: 16 })]; return k.asked.length }
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable' })
    expect(k.ownNode.uploads).toHaveLength(0)
    expect(k.node.uploads).toHaveLength(0)
  })

  it('answers in words about their node when it has no batch, and never sends the person to buy storage in the browser', async () => {
    const k = kit()
    k.chosen = 'own'
    k.ownNode.stampsNow = []
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: expect.stringContaining('Your Swarm node lists no postage batch') as string })
    const notice = k.asked.find((spec) => spec.kind === 'notice')
    expect(JSON.stringify(notice ?? {})).not.toContain('Swarm package')
    expect(k.stats.reading().uploads).toMatchObject({ 'no-batch': 1 })
    expect(k.stats.reading().ownNode.uploads).toMatchObject({ 'no-batch': 1 })
  })

  it('says to give a token when their node refuses the listing of batches', async () => {
    const k = kit()
    k.chosen = 'own'
    k.ownNode.stampsOk = false
    k.ownNode.stampsBecause = 'unauthorized'
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.token })
    k.ownNode.stampsBecause = undefined
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.noStorage })
  })

  it('never falls back to the browser\'s own node when theirs is chosen and this process cannot ask it', async () => {
    const k = kit()
    k.chosen = 'own'
    k.ownNamed = false
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.browserNodeOnly })
    await expect(k.publisher.batches(call())).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.browserNodeOnly })
    await expect(k.publisher.feedCreate(call(), 'site')).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.browserNodeOnly })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toBeDefined()
    expect(k.node.uploads).toHaveLength(0)
    expect(k.node.manifests).toHaveLength(0)
    expect(k.node.updates).toHaveLength(0)
    expect(k.checked).toHaveLength(0)
  })

  it('finishes a call on the node it began on, though the choice changes while the person answers the sheet', async () => {
    const k = kit()
    k.chosen = 'own'
    const original = k.asked.push.bind(k.asked)
    k.asked.push = (...specs) => { original(...specs); k.chosen = 'builtin'; return k.asked.length }
    expect(await k.publisher.upload(call(), CID)).toMatchObject({ verdict: 'ok' })
    expect(k.ownNode.uploads).toHaveLength(1)
    expect(k.node.uploads).toHaveLength(0)
  })

  it('is never paused for credit, however long it takes, and its failure is in words about their node', async () => {
    const k = kit()
    k.chosen = 'own'
    let settle: (value: { ok: false, because: 'unauthorized' }) => void = () => {}
    k.ownNode.uploadAnswer = async () => await new Promise((resolve) => { settle = resolve as typeof settle })
    expect(await k.publisher.upload(call({ ms: 5_000 }), CID)).toEqual({ verdict: 'uploading', state: 'sending' })
    k.clock.now += 5 * 60 * 60_000
    expect(await k.publisher.upload(call({ ms: 5_000 }), CID)).toEqual({ verdict: 'uploading', state: 'sending' })
    settle({ ok: false, because: 'unauthorized' })
    await k.jobs.running(`${SITE}\n${CID}\nown`)?.done
    await expect(k.publisher.upload(call(), CID)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.token })
    expect(k.stats.reading().ownNode.uploads).toMatchObject({ failed: 1 })
  })

  it('counts an upload apart for their node, and in the total too', async () => {
    const k = kit()
    await k.publisher.upload(call(), CID)
    k.chosen = 'own'
    k.clock.now += 11 * 60_000
    await k.publisher.upload(call(), CID)
    const reading = k.stats.reading()
    expect(reading.uploads).toMatchObject({ done: 2 })
    expect(reading.ownNode.uploads).toMatchObject({ done: 1 })
    expect(reading.ownNode.chosen).toBe('own')
  })
})

describe('feeds through the node the person named', () => {
  it('posts the manifest to their node under their batch, and signs updates with the browser\'s key for the same feed', async () => {
    const k = kit({ vault: sealed() })
    await uploadedBefore(k, TARGET, 'ee'.repeat(32))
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
    await uploadedBefore(k, TARGET, 'ee'.repeat(32))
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
    await uploadedBefore(k, TARGET, 'ee'.repeat(32))
    k.chosen = 'own'
    await k.publisher.feedCreate(call(), 'site')
    k.ownNode.updateAnswer = async () => ({ ok: false, because: 'unauthorized' })
    await expect(k.publisher.feedUpdate(call(), 'site', TARGET)).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.token })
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
    await uploadedBefore(k, TARGET)
    k.chosen = 'own'
    const feed = await k.publisher.feedCreate(call(), 'private-label')
    await k.publisher.feedUpdate(call(), 'private-label', TARGET)
    await k.publisher.upload(call(), CID)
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
