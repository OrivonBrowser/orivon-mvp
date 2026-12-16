import { describe, expect, it } from 'vitest'
import { buildFeedManifest, buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { signFeedUpdate } from '../../../../protocols/swarm/feed-update.js'
import { createNodeApi } from '../node-api.js'
import type { NodeFetch } from '../node-api.js'
import type { ReadBack, SentFile } from '../own-node/read-back.js'

const BATCH = 'ab'.repeat(32)
const TOPIC = 'cd'.repeat(32)
const REFERENCE = 'ef'.repeat(32)
const KEY = new Uint8Array(32).fill(7)
const OWNER = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
const signal = new AbortController().signal
const text = (value: string): Uint8Array => new TextEncoder().encode(value)
const SENT: SentFile[] = [{ path: 'index.html', bytes: text('<h1>garden</h1>') }, { path: 'a.css', bytes: text('a{}') }]

/** A node that answers an upload with `reference` and serves the chunks it holds. */
function node (store: Map<string, Uint8Array>, reference: string, extra: (url: string) => Response | undefined = () => undefined): { fetch: NodeFetch, asked: string[] } {
  const asked: string[] = []
  const fetch: NodeFetch = async (url, init) => {
    asked.push(`${init?.method ?? 'GET'} ${url}`)
    const forced = extra(url)
    if (forced !== undefined) return forced
    if (init?.method === 'POST') return new Response(JSON.stringify({ reference }), { status: 201, headers: { 'content-type': 'application/json' } })
    const address = /\/chunks\/([0-9a-f]{64})$/.exec(url)?.[1]
    const held = address === undefined ? undefined : store.get(address)
    return held === undefined ? new Response('{}', { status: 404 }) : new Response(Buffer.from(held), { status: 200 })
  }
  return { fetch, asked }
}

const bare = { tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal }
const upload = { ...bare, files: SENT }

function withReadBack (fetch: NodeFetch): { api: ReturnType<typeof createNodeApi>, counted: ReadBack[] } {
  const counted: ReadBack[] = []
  return { api: createNodeApi({ endpoint: () => 'http://192.168.1.20:1633', fetch, readBack: { counted: (outcome) => { counted.push(outcome) } } }), counted }
}

describe('an upload to a node the person named is read back', () => {
  it('is accepted when the node holds, under its reference, the files that were sent', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite(Object.fromEntries(SENT.map((file) => [file.path, file.bytes])), store) as string
    const { api, counted } = withReadBack(node(store, root).fetch)
    expect(await api.upload(upload)).toEqual({ ok: true, reference: root })
    expect(counted).toEqual(['verified'])
  })

  it('is not accepted when the node holds other files under the reference it answered', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite({ 'index.html': text('<h1>somebody else</h1>'), 'a.css': text('b{}') }, store) as string
    const { api, counted } = withReadBack(node(store, root).fetch)
    expect(await api.upload(upload)).toEqual({ ok: false, because: 'unverified' })
    expect(counted).toEqual(['mismatch'])
  })

  it('is not accepted when the node cannot show what it answered', async () => {
    const { api, counted } = withReadBack(node(new Map(), REFERENCE).fetch)
    expect(await api.upload(upload)).toEqual({ ok: false, because: 'unreachable' })
    expect(counted).toEqual(['unreadable'])
  })

  it('reads back with the same fetch and endpoint the person named, and only from /chunks', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildSite(Object.fromEntries(SENT.map((file) => [file.path, file.bytes])), store) as string
    const seen = node(store, root)
    await withReadBack(seen.fetch).api.upload(upload)
    const reads = seen.asked.filter((line) => line.startsWith('GET'))
    expect(reads.length).toBeGreaterThan(0)
    for (const line of reads) expect(line).toMatch(/^GET http:\/\/192\.168\.1\.20:1633\/chunks\/[0-9a-f]{64}$/)
  })

  it('reads nothing back when the upload failed, and counts nothing', async () => {
    const seen = node(new Map(), REFERENCE, () => new Response('{}', { status: 402 }))
    const { api, counted } = withReadBack(seen.fetch)
    expect(await api.upload(upload)).toEqual({ ok: false, because: 'refused' })
    expect(counted).toEqual([])
    expect(seen.asked.filter((line) => line.startsWith('GET'))).toEqual([])
  })

  it('is not read back for the browser\'s own node, which is not asked to prove its answers', async () => {
    const seen = node(new Map(), REFERENCE)
    const api = createNodeApi({ endpoint: () => 'http://127.0.0.1:1633', fetch: seen.fetch })
    expect(await api.upload(upload)).toEqual({ ok: true, reference: REFERENCE })
    expect(seen.asked).toEqual(['POST http://127.0.0.1:1633/bzz'])
  })
})

describe('a feed manifest on a node the person named is read back', () => {
  it('is accepted when the manifest names the owner and the topic asked for', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildFeedManifest({ owner: OWNER, topic: TOPIC }, store) as string
    const { api, counted } = withReadBack(node(store, root).fetch)
    expect(await api.feedManifest(OWNER, TOPIC, BATCH, signal)).toEqual({ ok: true, reference: root })
    expect(counted).toEqual(['verified'])
  })

  it('is not accepted when the manifest names another feed', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildFeedManifest({ owner: '11'.repeat(20), topic: TOPIC }, store) as string
    const { api, counted } = withReadBack(node(store, root).fetch)
    expect(await api.feedManifest(OWNER, TOPIC, BATCH, signal)).toEqual({ ok: false, because: 'unverified' })
    expect(counted).toEqual(['mismatch'])
  })
})

describe('a node whose token could not be read', () => {
  /** What the node's own fetch throws when the token could not be read: the request is not made. */
  const unread = Object.assign(new Error('the token of the node could not be read just now'), { name: 'TokenUnread' })
  const unreached = createNodeApi({ endpoint: () => 'http://192.168.1.20:1633', fetch: async () => { throw unread } })

  it('is told so on every request, and is not a node that did not answer', async () => {
    expect(await unreached.stamps(signal)).toEqual({ ok: false, because: 'token-unread' })
    expect(await unreached.upload(bare)).toEqual({ ok: false, because: 'token-unread' })
    expect(await unreached.feedManifest(OWNER, TOPIC, BATCH, signal)).toEqual({ ok: false, because: 'token-unread' })
    expect(await unreached.postUpdate(signFeedUpdate(KEY, TOPIC, 0n, 1_700_000_000, REFERENCE), BATCH, signal)).toEqual({ ok: false, because: 'token-unread' })
  })

  it('leaves a request that failed for another reason as unreachable', async () => {
    const down = createNodeApi({ endpoint: () => 'http://192.168.1.20:1633', fetch: async () => { throw new Error('connection refused') } })
    expect(await down.stamps(signal)).toEqual({ ok: false })
    expect(await down.upload(bare)).toEqual({ ok: false, because: 'unreachable' })
    expect(await down.feedManifest(OWNER, TOPIC, BATCH, signal)).toEqual({ ok: false, because: 'unreachable' })
  })
})

describe('a node that wants a token', () => {
  const plain = createNodeApi({ endpoint: () => 'http://192.168.1.20:1633', fetch: async () => new Response('{"message":"unauthorized"}', { status: 401 }) })
  const forbidden = createNodeApi({ endpoint: () => 'http://192.168.1.20:1633', fetch: async () => new Response('{}', { status: 403 }) })

  it.each([['401', plain], ['403', forbidden]])('is told so by a %s on every request', async (_status, api) => {
    expect(await api.stamps(signal)).toEqual({ ok: false, because: 'unauthorized' })
    expect(await api.upload(bare)).toEqual({ ok: false, because: 'unauthorized' })
    expect(await api.feedManifest(OWNER, TOPIC, BATCH, signal)).toEqual({ ok: false, because: 'unauthorized' })
    expect(await api.postUpdate(signFeedUpdate(KEY, TOPIC, 0n, 1_700_000_000, REFERENCE), BATCH, signal)).toEqual({ ok: false, because: 'unauthorized' })
  })
})
