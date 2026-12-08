import { describe, expect, it } from 'vitest'
import { bytesToHex } from 'viem'
import { signFeedUpdate } from '../../../../protocols/swarm/feed-update.js'
import { createNodeApi } from '../node-api.js'
import type { NodeFetch } from '../node-api.js'

const BATCH = 'ab'.repeat(32)
const TOPIC = 'cd'.repeat(32)
const REFERENCE = 'ef'.repeat(32)
const KEY = new Uint8Array(32).fill(7)
const signal = new AbortController().signal

interface Seen { readonly url: string, readonly method: string, readonly headers: Record<string, string>, readonly body: Uint8Array | undefined }

function node (answer: (seen: Seen) => Response | Error): { readonly fetch: NodeFetch, readonly seen: Seen[] } {
  const seen: Seen[] = []
  const fetch: NodeFetch = async (url, init) => {
    const entry: Seen = { url, method: init?.method ?? 'GET', headers: Object.fromEntries(new Headers(init?.headers)), body: init?.body as Uint8Array | undefined }
    seen.push(entry)
    const reply = answer(entry)
    if (reply instanceof Error) throw reply
    return reply
  }
  return { fetch, seen }
}

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const api = (fetch: NodeFetch) => createNodeApi({ endpoint: () => 'http://127.0.0.1:1633', fetch })

describe('the upload of a folder', () => {
  it('goes through the fetch made for uploads, and every other request through the ordinary one', async () => {
    const ordinary = node(() => json(200, { stamps: [] }))
    const slow = node(() => json(201, { reference: REFERENCE }))
    const both = createNodeApi({ endpoint: () => 'http://127.0.0.1:1633', fetch: ordinary.fetch, uploadFetch: slow.fetch })
    await both.upload({ tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal })
    await both.stamps(signal)
    expect(slow.seen.map((entry) => entry.url)).toEqual(['http://127.0.0.1:1633/bzz'])
    expect(ordinary.seen.map((entry) => entry.url)).toEqual(['http://127.0.0.1:1633/stamps'])
  })

  it('posts the archive to /bzz as a collection under the batch, with its index document and the time a chunk may take', async () => {
    const { fetch, seen } = node(() => json(201, { reference: REFERENCE }))
    const tar = Uint8Array.of(1, 2, 3)
    const done = await api(fetch).upload({ tar, batchId: BATCH, index: true, error: false, signal })
    expect(done).toEqual({ ok: true, reference: REFERENCE })
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ url: 'http://127.0.0.1:1633/bzz', method: 'POST' })
    expect(seen[0]?.headers).toMatchObject({ 'swarm-collection': 'true', 'swarm-postage-batch-id': BATCH, 'swarm-index-document': 'index.html', 'content-type': 'application/x-tar' })
    expect(seen[0]?.headers['swarm-chunk-retrieval-timeout']).toBe('120s')
    expect(seen[0]?.headers['swarm-error-document']).toBeUndefined()
    expect(seen[0]?.body).toEqual(tar)
  })

  it('names the error document only when the folder has one, and the index document only when it has one', async () => {
    const { fetch, seen } = node(() => json(201, { reference: REFERENCE }))
    await api(fetch).upload({ tar: Uint8Array.of(1), batchId: BATCH, index: false, error: true, signal })
    expect(seen[0]?.headers['swarm-error-document']).toBe('404.html')
    expect(seen[0]?.headers['swarm-index-document']).toBeUndefined()
  })

  it('maps what the node answers to why an upload ended', async () => {
    const cases: ReadonlyArray<readonly [number, string]> = [[402, 'refused'], [400, 'refused'], [422, 'refused'], [413, 'too-big'], [502, 'no-peer'], [504, 'no-peer'], [503, 'unreachable'], [500, 'no-peer']]
    for (const [status, because] of cases) {
      const done = await api(node(() => json(status, { message: 'x' })).fetch).upload({ tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal })
      expect(done, String(status)).toEqual({ ok: false, because })
    }
  })

  it('says unreachable when the node cannot be reached, and ceiling when the call was stopped for its time', async () => {
    expect(await api(node(() => new Error('connect ECONNREFUSED')).fetch).upload({ tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal })).toEqual({ ok: false, because: 'unreachable' })
    const stopped = new AbortController()
    stopped.abort(new DOMException('the ceiling', 'TimeoutError'))
    expect(await api(node(() => new Error('aborted')).fetch).upload({ tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal: stopped.signal })).toEqual({ ok: false, because: 'ceiling' })
  })

  it('does not believe a reference that is not 64 lowercase hexadecimal characters', async () => {
    for (const reference of ['', 'EF'.repeat(32), 'ef'.repeat(31), 5]) {
      const done = await api(node(() => json(201, { reference })).fetch).upload({ tar: Uint8Array.of(1), batchId: BATCH, index: true, error: false, signal })
      expect(done, String(reference)).toEqual({ ok: false, because: 'unreachable' })
    }
  })
})

describe('the batches', () => {
  it('reads the node\'s list of stamps', async () => {
    const { fetch, seen } = node(() => json(200, { stamps: [{ batchID: BATCH, usable: true, exists: true, depth: 20, bucketDepth: 16, utilization: 1, batchTTL: 86_400 }] }))
    const listed = await api(fetch).stamps(signal)
    expect(seen[0]?.url).toBe('http://127.0.0.1:1633/stamps')
    expect(listed.ok && listed.stamps).toHaveLength(1)
  })

  it('says it could not read them when the node does not answer well', async () => {
    expect(await api(node(() => json(500, {})).fetch).stamps(signal)).toEqual({ ok: false })
    expect(await api(node(() => new Error('down')).fetch).stamps(signal)).toEqual({ ok: false })
  })
})

describe('the update of a feed', () => {
  const update = signFeedUpdate(KEY, TOPIC, 0n, 1_700_000_000, REFERENCE)

  it('posts the payload chunk to /soc under the owner and the id, with the signature and the batch', async () => {
    const { fetch, seen } = node(() => json(201, { reference: update.address }))
    expect(await api(fetch).postUpdate(update, BATCH, signal)).toEqual({ ok: true })
    expect(seen[0]?.method).toBe('POST')
    const url = new URL(seen[0]?.url ?? '')
    expect(url.pathname).toBe(`/soc/${update.owner}/${bytesToHex(update.id).slice(2)}`)
    expect(url.searchParams.get('sig')).toBe(bytesToHex(update.signature).slice(2))
    expect(seen[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)
    expect(seen[0]?.body).toEqual(update.wrapped)
  })

  it('refuses an answer for another address than the update\'s own', async () => {
    expect(await api(node(() => json(201, { reference: '00'.repeat(32) })).fetch).postUpdate(update, BATCH, signal)).toEqual({ ok: false, because: 'unreachable' })
  })

  it('maps a refusal to why it ended', async () => {
    expect(await api(node(() => json(402, {})).fetch).postUpdate(update, BATCH, signal)).toEqual({ ok: false, because: 'refused' })
    expect(await api(node(() => json(504, {})).fetch).postUpdate(update, BATCH, signal)).toEqual({ ok: false, because: 'no-peer' })
  })
})

describe('the feed manifest', () => {
  it('posts to /feeds under the owner and the topic with the batch, and answers its reference', async () => {
    const { fetch, seen } = node(() => json(201, { reference: REFERENCE }))
    expect(await api(fetch).feedManifest('19e7e376e7c213b7e7e7e46cc70a5dd086daff2a', TOPIC, BATCH, signal)).toEqual({ ok: true, reference: REFERENCE })
    expect(new URL(seen[0]?.url ?? '').pathname).toBe(`/feeds/19e7e376e7c213b7e7e7e46cc70a5dd086daff2a/${TOPIC}`)
    expect(seen[0]?.headers['swarm-postage-batch-id']).toBe(BATCH)
  })
})

describe('whether an update is on the network', () => {
  it('is yes for a chunk, no for a missing one, and a failure for anything else', async () => {
    const owner = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
    expect(await api(node(() => new Response(new Uint8Array(10), { status: 200 })).fetch).updateExists(owner, TOPIC, 3n, signal)).toBe(true)
    expect(await api(node(() => json(404, {})).fetch).updateExists(owner, TOPIC, 3n, signal)).toBe(false)
    await expect(api(node(() => json(500, {})).fetch).updateExists(owner, TOPIC, 3n, signal)).rejects.toThrow()
    await expect(api(node(() => new Error('down')).fetch).updateExists(owner, TOPIC, 3n, signal)).rejects.toThrow()
  })

  it('asks for the chunk at the update\'s own address', async () => {
    const { fetch, seen } = node(() => json(404, {}))
    const owner = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
    await api(fetch).updateExists(owner, TOPIC, 300n, signal)
    expect(new URL(seen[0]?.url ?? '').pathname).toMatch(/^\/chunks\/[0-9a-f]{64}$/)
  })
})

describe('the node\'s idea of the next index', () => {
  it('reads it from the headers of the feed lookup, and has none when the lookup fails', async () => {
    const owner = '19e7e376e7c213b7e7e7e46cc70a5dd086daff2a'
    const answered = new Response('{}', { status: 200, headers: { 'swarm-feed-index': '0000000000000002', 'swarm-feed-index-next': '0000000000000003' } })
    expect(await api(node(() => answered).fetch).feedHint(owner, TOPIC, signal)).toBe(3n)
    expect(await api(node(() => json(404, {})).fetch).feedHint(owner, TOPIC, signal)).toBeUndefined()
    expect(await api(node(() => new Error('down')).fetch).feedHint(owner, TOPIC, signal)).toBeUndefined()
    expect(await api(node(() => new Response('{}', { status: 200, headers: { 'swarm-feed-index-next': 'zz' } })).fetch).feedHint(owner, TOPIC, signal)).toBeUndefined()
  })
})
