import { describe, expect, it } from 'vitest'
import { tarOf } from '../../../../protocols/tar/site-tar.js'
import type { Stamp } from '../../node-protocol/storage-plan.js'
import type { NodeApi, PostedReference, UploadRequest } from '../node-api.js'
import { BATCH_WORDS, FAILED_WORDS, NODE_DOWN, NOT_LISTED, NOT_WHOLE } from '../page-words.js'
import { OWN_NODE_BATCH_WORDS, OWN_NODE_PAGE_WORDS } from '../own-node-page-words.js'
import { NODE_WORDS } from '../own-node/words.js'
import { Staging } from '../staged.js'
import { createStagedUpload } from '../staged-upload.js'
import type { StagedUploadDeps } from '../staged-upload.js'
import { UploadJobs } from '../uploads.js'
import { useErrorMakers } from '../words.js'

useErrorMakers({ refusal: (reason) => Object.assign(new Error(reason), { code: 'invalid' }), unavailable: (words) => Object.assign(new Error(words), { code: 'unavailable' }), unsent: (words) => Object.assign(new Error(words), { code: 'unavailable', unsent: true }) })

const BATCH = 'ab'.repeat(32)
const REFERENCE = 'ef'.repeat(32)
const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 41 * 86_400, ...over })
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const ARCHIVE = tarOf([{ path: 'index.html', bytes: text('<h1>hi</h1>') }])

function world (over: Partial<StagedUploadDeps> = {}): { flow: ReturnType<typeof createStagedUpload>, staging: Staging, sent: UploadRequest[], hold: { answer: () => Promise<PostedReference>, stamps: Stamp[], stampsOk: boolean } } {
  const sent: UploadRequest[] = []
  const hold = { answer: async (): Promise<PostedReference> => ({ ok: true, reference: REFERENCE }), stamps: [stamp()], stampsOk: true }
  const node = {
    stamps: async () => hold.stampsOk ? { ok: true as const, stamps: hold.stamps } : { ok: false as const },
    upload: async (request: UploadRequest) => { sent.push(request); return await hold.answer() }
  } as unknown as NodeApi
  const staging = new Staging({ now: Date.now })
  const flow = createStagedUpload({ staging, node, nodeReady: async () => undefined, check: async () => undefined, jobs: new UploadJobs({ now: Date.now }), now: Date.now, ...over })
  return { flow, staging, sent, hold }
}

const stage = (staging: Staging, space = 'site', id = 'u1', archive = ARCHIVE): void => {
  staging.begin(space, id, archive.length)
  staging.add(space, id, archive)
}
const call = (space = 'site', ms = 60_000): { space: string, ms: number } => ({ space, ms })

describe('uploading what a site handed over', () => {
  it('sends the files as one collection under the batch and answers the reference, the bytes and the files', async () => {
    const { flow, staging, sent } = world()
    stage(staging)
    expect(await flow.upload(call(), 'u1')).toEqual({ verdict: 'ok', reference: REFERENCE, bytes: 11, files: 1 })
    expect(sent).toHaveLength(1)
    expect(sent[0]?.batchId).toBe(BATCH)
    expect(sent[0]?.index).toBe(true)
    expect(sent[0]?.tar).toEqual(ARCHIVE)
  })

  it('sends nothing for an id never begun, one another space began, one sent already and an archive not whole', async () => {
    const { flow, staging, sent } = world()
    await expect(flow.upload(call(), 'nothing')).rejects.toMatchObject({ code: 'invalid' })
    stage(staging, 'other', 'u1')
    await expect(flow.upload(call('site'), 'u1')).rejects.toMatchObject({ code: 'invalid' })
    staging.begin('site', 'u2', ARCHIVE.length)
    await expect(flow.upload(call(), 'u2')).rejects.toMatchObject({ code: 'unavailable', message: NOT_WHOLE, unsent: true })
    stage(staging, 'site', 'u3')
    await flow.upload(call(), 'u3')
    await expect(flow.upload(call(), 'u3')).rejects.toMatchObject({ code: 'invalid' })
    expect(sent).toHaveLength(1)
  })

  it('sends nothing, and says why, when the check blocks, and the verdict is what a rejoin answers too', async () => {
    const { flow, staging, sent } = world({ check: async () => ({ verdict: 'exclude', paths: ['.env'] }) })
    stage(staging)
    expect(await flow.upload(call(), 'u1')).toEqual({ verdict: 'exclude', paths: ['.env'] })
    expect(await flow.status(call(), 'u1')).toEqual({ verdict: 'exclude', paths: ['.env'] })
    expect(sent).toHaveLength(0)
  })

  it('sends nothing for an archive that is not a folder it takes, and for a node that does not run', async () => {
    const bad = world()
    stage(bad.staging, 'site', 'u1', text('x'.repeat(600)))
    await expect(bad.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable' })
    const down = world({ nodeReady: async () => '' })
    stage(down.staging)
    await expect(down.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: NODE_DOWN, unsent: true })
    expect(bad.sent.length + down.sent.length).toBe(0)
  })

  it('says to choose a node of one\'s own when the browser\'s has no storage, in one short line, and sends nothing', async () => {
    const { flow, staging, sent, hold } = world()
    hold.stamps = []
    stage(staging)
    await expect(flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: BATCH_WORDS['no-batch'], unsent: true })
    expect(BATCH_WORDS['no-batch']).toMatch(/Swarm package.*node of your own/)
    stage(staging, 'site', 'u2')
    hold.stampsOk = false
    await expect(flow.upload(call(), 'u2')).rejects.toMatchObject({ message: NOT_LISTED })
    expect(sent).toHaveLength(0)
    for (const words of [...Object.values(BATCH_WORDS), ...Object.values(FAILED_WORDS), ...Object.values(OWN_NODE_PAGE_WORDS), ...Object.values(OWN_NODE_BATCH_WORDS), NODE_DOWN, NOT_LISTED, NOT_WHOLE]) expect(words.length).toBeLessThanOrEqual(80)
  })

  it('answers uploading while the node takes its time, and a rejoin gets the reference once it is done', async () => {
    let finish: (posted: PostedReference) => void = () => {}
    const { flow, staging, hold } = world()
    hold.answer = async () => await new Promise<PostedReference>((resolve) => { finish = resolve })
    stage(staging)
    expect(await flow.upload(call('site', 5_020), 'u1')).toEqual({ verdict: 'uploading', state: 'sending' })
    await expect(flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'invalid' })
    expect(await flow.status(call('site', 5_020), 'u1')).toEqual({ verdict: 'uploading', state: 'sending' })
    finish({ ok: true, reference: REFERENCE })
    expect(await flow.status(call(), 'u1')).toEqual({ verdict: 'ok', reference: REFERENCE, bytes: 11, files: 1 })
    expect(await flow.status(call(), 'u1')).toMatchObject({ verdict: 'ok' })
  })

  it('tells a failed upload in short words, each time it is asked after, and never to another space', async () => {
    const { flow, staging, hold } = world()
    hold.answer = async () => ({ ok: false, because: 'no-peer' })
    stage(staging)
    await expect(flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: FAILED_WORDS['no-peer'] })
    await expect(flow.status(call(), 'u1')).rejects.toMatchObject({ message: FAILED_WORDS['no-peer'] })
    await expect(flow.status(call('other'), 'u1')).rejects.toMatchObject({ code: 'invalid' })
    await expect(flow.status(call(), 'never-sent')).rejects.toMatchObject({ code: 'invalid' })
  })
})

describe('uploading through the node the person chose', () => {
  const ownNode = (sent: UploadRequest[], over: { ready?: string } = {}): { kind: 'own', node: NodeApi, ready: () => Promise<string | undefined> } => ({
    kind: 'own',
    node: {
      stamps: async () => ({ ok: true as const, stamps: [stamp()] }),
      upload: async (request: UploadRequest) => { sent.push(request); return { ok: true as const, reference: REFERENCE } }
    } as unknown as NodeApi,
    ready: async () => over.ready
  })

  it('sends the files to the person\'s node, with the files for the read-back, and nothing to the browser\'s own', async () => {
    const own: UploadRequest[] = []
    const { flow, staging, sent } = world({ chosen: () => ({ kind: 'own', handle: ownNode(own) }) })
    stage(staging)
    expect(await flow.upload(call(), 'u1')).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    expect(own).toHaveLength(1)
    expect(own[0]?.files?.map((file) => file.path)).toEqual(['index.html'])
    expect(sent).toHaveLength(0)
  })

  it('never falls back to the browser\'s own node: a chosen node that is not named, or not ready, sends nothing, in words', async () => {
    const none = world({ chosen: () => ({ kind: 'own', handle: undefined }) })
    stage(none.staging)
    await expect(none.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: OWN_NODE_PAGE_WORDS.none, unsent: true })
    expect(none.sent).toHaveLength(0)
    const own: UploadRequest[] = []
    const notReady = world({ chosen: () => ({ kind: 'own', handle: ownNode(own, { ready: 'Your Swarm node is not ready yet.' }) }) })
    stage(notReady.staging)
    await expect(notReady.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: 'Your Swarm node is not ready yet.', unsent: true })
    expect(own).toHaveLength(0)
    expect(notReady.sent).toHaveLength(0)
  })

  it('answers in words about their node when it has no batch, and never sends the person to the Swarm package to buy storage', async () => {
    const own: UploadRequest[] = []
    const handle = ownNode(own)
    Object.assign(handle.node, { stamps: async () => ({ ok: true as const, stamps: [] }) })
    const { flow, staging } = world({ chosen: () => ({ kind: 'own', handle }) })
    stage(staging)
    const refused = await flow.upload(call(), 'u1').catch((error: unknown) => error as Error)
    expect(refused).toMatchObject({ code: 'unavailable', message: OWN_NODE_BATCH_WORDS['no-batch'] })
    expect((refused as Error).message).not.toContain('Swarm package')
    expect(own).toHaveLength(0)
  })

  it('says to give a token when their node refuses the listing of batches, and that it lists none when it only fails', async () => {
    const own: UploadRequest[] = []
    const handle = ownNode(own)
    let because: 'unauthorized' | undefined = 'unauthorized'
    Object.assign(handle.node, { stamps: async () => ({ ok: false as const, ...(because === undefined ? {} : { because }) }) })
    const { flow, staging } = world({ chosen: () => ({ kind: 'own', handle }) })
    stage(staging)
    await expect(flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: OWN_NODE_PAGE_WORDS.token })
    because = undefined
    stage(staging, 'site', 'u2')
    await expect(flow.upload(call(), 'u2')).rejects.toMatchObject({ code: 'unavailable', message: OWN_NODE_PAGE_WORDS.noStorage })
    expect(own).toHaveLength(0)
  })

  it('tells a token that could not be read as that, never as a node that did not answer, at the listing and at the upload, and sends nothing for the first', async () => {
    const own: UploadRequest[] = []
    const listing = ownNode(own)
    Object.assign(listing.node, { stamps: async () => ({ ok: false as const, because: 'token-unread' as const }) })
    const first = world({ chosen: () => ({ kind: 'own', handle: listing }) })
    stage(first.staging)
    await expect(first.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.tokenRead, unsent: true })
    expect(own).toHaveLength(0)
    const posting = ownNode(own)
    Object.assign(posting.node, { upload: async () => ({ ok: false as const, because: 'token-unread' as const }) })
    const second = world({ chosen: () => ({ kind: 'own', handle: posting }) })
    stage(second.staging)
    await expect(second.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable', message: NODE_WORDS.tokenRead })
    expect(FAILED_WORDS['token-unread']).toBe(NODE_WORDS.tokenRead)
    expect(NODE_WORDS.tokenRead).not.toBe(OWN_NODE_PAGE_WORDS.unreachable)
  })

  it('finishes an upload on the node it began on, though the person changes their choice while it runs', async () => {
    const own: UploadRequest[] = []
    let finish: (posted: PostedReference) => void = () => {}
    const handle = ownNode(own)
    Object.assign(handle.node, { upload: async (request: UploadRequest) => { own.push(request); return await new Promise<PostedReference>((resolve) => { finish = resolve }) } })
    let kind: 'own' | 'builtin' = 'own'
    const { flow, staging, sent } = world({ chosen: () => kind === 'own' ? { kind: 'own', handle } : { kind: 'builtin', handle: undefined } })
    stage(staging)
    expect(await flow.upload(call('site', 5_020), 'u1')).toEqual({ verdict: 'uploading', state: 'sending' })
    kind = 'builtin'
    finish({ ok: true, reference: REFERENCE })
    expect(await flow.status(call(), 'u1')).toMatchObject({ verdict: 'ok', reference: REFERENCE })
    expect(own).toHaveLength(1)
    expect(sent).toHaveLength(0)
  })

  it('counts how each upload ended and through which node, once, and counts a refusal before anything was sent', async () => {
    const counted: string[] = []
    const own: UploadRequest[] = []
    const through = world({ chosen: () => ({ kind: 'own', handle: ownNode(own) }), counted: (outcome, node) => { counted.push(`${node}:${outcome}`) } })
    stage(through.staging)
    await through.flow.upload(call(), 'u1')
    const none = world({ chosen: () => ({ kind: 'own', handle: undefined }), counted: (outcome, node) => { counted.push(`${node}:${outcome}`) } })
    stage(none.staging)
    await expect(none.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable' })
    const failing = world({ counted: (outcome, node) => { counted.push(`${node}:${outcome}`) } })
    failing.hold.answer = async () => ({ ok: false, because: 'unreachable' })
    stage(failing.staging)
    await expect(failing.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable' })
    const blocked = world({ check: async () => ({ verdict: 'exclude', paths: ['index.html'] }), counted: (outcome, node) => { counted.push(`${node}:${outcome}`) } })
    stage(blocked.staging)
    await blocked.flow.upload(call(), 'u1')
    expect(counted).toEqual(['own:done', 'own:unavailable', 'builtin:failed', 'builtin:check-refused'])
  })

  it('counts what the check found as a kind of its own, once for each upload that reached it, and an upload with no room for it apart from one that could not be asked', async () => {
    const found: string[] = []
    const counted: string[] = []
    const watch = { verdicted: (verdict: string) => { found.push(verdict) }, counted: (outcome: string) => { counted.push(outcome) } } as Partial<StagedUploadDeps>
    const clean = world(watch)
    stage(clean.staging)
    await clean.flow.upload(call(), 'u1')
    const blocked = world({ ...watch, check: async () => ({ verdict: 'ask-agent', kinds: ['secret'] }) })
    stage(blocked.staging)
    await blocked.flow.upload(call(), 'u1')
    const unread = world({ ...watch, check: async () => ({ verdict: 'unscanned', reason: 'unavailable' }) })
    stage(unread.staging)
    await unread.flow.upload(call(), 'u1')
    const full = world(watch)
    full.hold.stamps = []
    stage(full.staging)
    await expect(full.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable' })
    const silent = world(watch)
    silent.hold.stampsOk = false
    stage(silent.staging)
    await expect(silent.flow.upload(call(), 'u1')).rejects.toMatchObject({ code: 'unavailable' })
    expect(found).toEqual(['ok', 'ask-agent', 'unscanned', 'ok', 'ok'])
    expect(counted).toEqual(['done', 'check-refused', 'check-refused', 'no-batch', 'unavailable'])
  })
})
