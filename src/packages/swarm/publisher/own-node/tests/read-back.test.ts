import { describe, expect, it } from 'vitest'
import { buildFeedManifest, buildSite, chunkAddress } from '../../../../../../test/apps/swarm-gateway/encode.mjs'
import { filesToRead, READ_BACK_BYTES, READ_BACK_FILES, verifyCollection, verifyFeedManifest } from '../read-back.js'
import type { SentFile } from '../read-back.js'
import type { NodeFetch } from '../../../main/publishing/own-node/node-fetch.js'

const ENDPOINT = 'http://127.0.0.1:1633'
const OWNER = 'ab'.repeat(20)
const TOPIC = 'cd'.repeat(32)
const text = (value: string): Uint8Array => new TextEncoder().encode(value)

const SENT: SentFile[] = [
  { path: 'index.html', bytes: text('<!doctype html><title>garden</title><body>tomatoes in May</body>') },
  { path: 'style.css', bytes: text('body { color: #123 }') },
  { path: 'img/leaf.svg', bytes: text('<svg xmlns="http://www.w3.org/2000/svg"/>') }
]

/** A node that serves the chunks it holds on `/chunks`, and counts what it was asked. */
function nodeOver (store: Map<string, Uint8Array>, tamper?: (address: string, bytes: Uint8Array) => Uint8Array | number): { fetch: NodeFetch, asked: string[] } {
  const asked: string[] = []
  const fetch: NodeFetch = async (url) => {
    asked.push(url)
    const address = /\/chunks\/([0-9a-f]{64})$/.exec(url)?.[1]
    const held = address === undefined ? undefined : store.get(address)
    if (address === undefined || held === undefined) return new Response('{"message":"not found"}', { status: 404 })
    const shown = tamper?.(address, held) ?? held
    return typeof shown === 'number' ? new Response('no', { status: shown }) : new Response(Buffer.from(shown), { status: 200 })
  }
  return { fetch, asked }
}

function siteOf (files: readonly SentFile[]): { store: Map<string, Uint8Array>, root: string } {
  const store = new Map<string, Uint8Array>()
  const root = buildSite(Object.fromEntries(files.map((file) => [file.path, file.bytes])), store) as string
  return { store, root }
}

const signal = (): AbortSignal => new AbortController().signal

describe('a collection read back from the node', () => {
  it('is verified when the manifest names, for each file read, the bytes that were sent', async () => {
    const { store, root } = siteOf(SENT)
    const node = nodeOver(store)
    expect(await verifyCollection(node.fetch, ENDPOINT, root, SENT, signal())).toBe('verified')
    expect(node.asked.every((url) => url.startsWith(`${ENDPOINT}/chunks/`))).toBe(true)
  })

  it('is a mismatch when the reference names a manifest of other content', async () => {
    const other = siteOf([{ path: 'index.html', bytes: text('<h1>somebody else</h1>') }, { path: 'style.css', bytes: text('x') }, { path: 'img/leaf.svg', bytes: text('y') }])
    expect(await verifyCollection(nodeOver(other.store).fetch, ENDPOINT, other.root, SENT, signal())).toBe('mismatch')
  })

  it('is a mismatch when one read file differs in a single byte', async () => {
    const changed = SENT.map((file) => file.path === 'style.css' ? { ...file, bytes: text('body { color: #124 }') } : file)
    const { store, root } = siteOf(changed)
    expect(await verifyCollection(nodeOver(store).fetch, ENDPOINT, root, SENT, signal())).toBe('mismatch')
  })

  it('is a mismatch when the manifest has no entry for a file that was sent', async () => {
    const { store, root } = siteOf(SENT.filter((file) => file.path !== 'img/leaf.svg'))
    expect(await verifyCollection(nodeOver(store).fetch, ENDPOINT, root, SENT, signal())).toBe('mismatch')
  })

  it('is a mismatch when a chunk is not the one its address names, and no byte of it is believed', async () => {
    const { store, root } = siteOf(SENT)
    const index = new Set<string>()
    const node = nodeOver(store, (address, bytes) => {
      index.add(address)
      const copy = bytes.slice()
      copy[copy.length - 1] = copy[copy.length - 1]! ^ 1
      return copy
    })
    expect(await verifyCollection(node.fetch, ENDPOINT, root, SENT, signal())).toBe('mismatch')
  })

  it('is a mismatch when the node serves another encoding of the same manifest under the reference, which the files read back cannot tell apart', async () => {
    const plain = siteOf(SENT)
    const other = new Map<string, Uint8Array>()
    const otherRoot = buildSite(Object.fromEntries(SENT.map((file) => [file.path, file.bytes])), other, { obfuscationKey: new Uint8Array(32).fill(7) }) as string
    const node = nodeOver(new Map([...plain.store, ...other]), (address, bytes) => address === plain.root ? other.get(otherRoot) ?? bytes : bytes)
    expect(await verifyCollection(node.fetch, ENDPOINT, plain.root, SENT, signal())).toBe('mismatch')
  })

  it('is a mismatch when the root is a chunk that is not a manifest', async () => {
    const store = new Map<string, Uint8Array>()
    const chunk = new Uint8Array(8 + 5)
    chunk[0] = 5
    chunk.set(text('hello'), 8)
    const address = chunkAddress(chunk) as string
    store.set(address, chunk)
    expect(await verifyCollection(nodeOver(store).fetch, ENDPOINT, address, SENT, signal())).toBe('mismatch')
  })

  it.each([404, 500, 503])('is unreadable when the node answers %i for a chunk', async (status) => {
    const { store, root } = siteOf(SENT)
    expect(await verifyCollection(nodeOver(store, () => status).fetch, ENDPOINT, root, SENT, signal())).toBe('unreadable')
  })

  it('is unreadable when the node cannot be reached', async () => {
    const down: NodeFetch = async () => { throw new Error('connection refused') }
    expect(await verifyCollection(down, ENDPOINT, 'ab'.repeat(32), SENT, signal())).toBe('unreadable')
  })

  it('is unchecked when no file is small enough to read back', async () => {
    const big: SentFile[] = [{ path: 'video.mp4', bytes: new Uint8Array(READ_BACK_BYTES + 1) }]
    expect(await verifyCollection(nodeOver(new Map()).fetch, ENDPOINT, 'ab'.repeat(32), big, signal())).toBe('unchecked')
  })

  it('reads a file of several chunks back whole', async () => {
    const wide: SentFile[] = [{ path: 'index.html', bytes: Uint8Array.from({ length: 9000 }, (_, at) => at % 251) }]
    const { store, root } = siteOf(wide)
    expect(await verifyCollection(nodeOver(store).fetch, ENDPOINT, root, wide, signal())).toBe('verified')
  })
})

describe('which files are read back', () => {
  const file = (path: string, size: number): SentFile => ({ path, bytes: new Uint8Array(size) })

  it('puts the index document first, then the error document, then the smallest', () => {
    const chosen = filesToRead([file('big.js', 5000), file('404.html', 3000), file('tiny.txt', 1), file('index.html', 9000)])
    expect(chosen.map((each) => each.path)).toEqual(['index.html', '404.html', 'tiny.txt', 'big.js'])
  })

  it('stops at the number of files', () => {
    const many = Array.from({ length: 40 }, (_, at) => file(`f${String(at).padStart(2, '0')}.txt`, 10))
    expect(filesToRead(many)).toHaveLength(READ_BACK_FILES)
  })

  it('stops at the bytes, and passes over a file that does not fit for a smaller one that does', () => {
    const chosen = filesToRead([file('index.html', READ_BACK_BYTES - 10), file('a.bin', 11), file('b.bin', 5)])
    expect(chosen.map((each) => each.path)).toEqual(['index.html', 'b.bin'])
  })

  it('reads nothing of a file larger than the bound', () => {
    expect(filesToRead([file('index.html', READ_BACK_BYTES + 1)])).toEqual([])
  })
})

describe('a feed manifest read back from the node', () => {
  it('is verified when it names the owner and the topic that were asked for', async () => {
    const store = new Map<string, Uint8Array>()
    const root = buildFeedManifest({ owner: OWNER, topic: TOPIC }, store) as string
    expect(await verifyFeedManifest(nodeOver(store).fetch, ENDPOINT, root, { owner: OWNER, topic: TOPIC }, signal())).toBe('verified')
  })

  it('is a mismatch when it names another owner, another topic, or no feed at all', async () => {
    const store = new Map<string, Uint8Array>()
    const other = buildFeedManifest({ owner: 'ef'.repeat(20), topic: TOPIC }, store) as string
    const wrongTopic = buildFeedManifest({ owner: OWNER, topic: '12'.repeat(32) }, store) as string
    const site = buildSite({ 'index.html': 'x' }, store) as string
    const node = nodeOver(store)
    for (const root of [other, wrongTopic, site]) expect(await verifyFeedManifest(node.fetch, ENDPOINT, root, { owner: OWNER, topic: TOPIC }, signal())).toBe('mismatch')
  })

  it('is unreadable when the node does not hold it', async () => {
    expect(await verifyFeedManifest(nodeOver(new Map()).fetch, ENDPOINT, 'ab'.repeat(32), { owner: OWNER, topic: TOPIC }, signal())).toBe('unreadable')
  })
})
