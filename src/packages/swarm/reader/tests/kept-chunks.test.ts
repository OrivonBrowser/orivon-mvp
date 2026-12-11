// What the Swarm reader keeps of what it verified, in the page's own IndexedDB: a visited address or feed opens again with a node that answers nothing, every chunk is checked again on the way out, an unchecked
// chunk is never written, one space never reads another's rows, a retired space (or every space, as Clear cached data retires them) leaves no row, and the store is bounded.
import 'fake-indexeddb/auto'
import { concat } from 'viem'
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../../broker/policy/principal.js'
import { createForgetSender } from '../../../../main/integration-host/forget-sender.js'
import type { Fetch } from '../../../../protocols/gateways/gateways.js'
import { MAX_CHUNK_BYTES } from '../../../../protocols/swarm/chunk.js'
import type { ChunkChecker } from '../../../../protocols/swarm/chunk-check.js'
import { checkHere } from '../../../../protocols/swarm/chunk-check.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { A, TEST_KEY, TOPIC, fakeSwarm, text } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildFeedManifest, buildSite, legacyUpdate, ownerOf, signFeedUpdate } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../feed-indexes.js'
import type { IndexStorage } from '../feed-indexes.js'
import { KeptChunkMemory, createKeptStore } from '../kept-chunks.js'
import { pageStorage } from './page-storage.test-helpers.js'
import { createReader } from '../row.js'
import type { SwarmReader } from '../row.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

let made = 0
const freshName = (): string => `swarm-kept-test-${String(++made)}`

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: swarmContent(referenceCid(reference)), provenance: { via: 'address' } })

/** A node that has none of the chunks and answers nothing else, counting what it is asked. */
function silentNode () {
  const asked: string[] = []
  return { asked, fetch: async (url: string): Promise<Response> => { asked.push(url); return new Response('not found', { status: 404 }) } }
}

async function readText (reader: SwarmReader, root: string, partition: string | undefined, path = '/'): Promise<string> {
  const site = await reader.gatherer.mount('swarm.eth', [recordFor(root)], undefined, partition)
  const file = await site.open(path)
  const parts: Uint8Array[] = []
  for await (const part of file.body) parts.push(part)
  return text(concat(parts))
}

const asRequest = <T>(made: IDBRequest<T>): Promise<T> => new Promise((resolve, reject) => { made.onsuccess = () => { resolve(made.result) }; made.onerror = () => { reject(made.error ?? new Error('failed')) } })

/** The keys of every row the page's database holds, read the way a tool beside the page would. */
async function rowsIn (name: string): Promise<{ chunks: Array<[string, string]>, updates: Array<[string, string]> }> {
  const database = await asRequest(indexedDB.open(name, 1))
  try {
    const keys = async (store: string): Promise<Array<[string, string]>> => (await asRequest(database.transaction(store).objectStore(store).getAllKeys())) as Array<[string, string]>
    return { chunks: await keys('chunks'), updates: await keys('updates') }
  } finally {
    database.close()
  }
}

/** Flips the last byte of every kept chunk, as a damaged or hand-edited store would. */
async function tamperKept (name: string): Promise<void> {
  const database = await asRequest(indexedDB.open(name, 1))
  const transaction = database.transaction('chunks', 'readwrite')
  const objects = transaction.objectStore('chunks')
  for (const key of await asRequest(objects.getAllKeys())) {
    const row = await asRequest(objects.get(key)) as { bytes: Uint8Array, at: number }
    row.bytes[row.bytes.length - 1] = row.bytes[row.bytes.length - 1]! ^ 1
    await asRequest(objects.put(row, key))
  }
  await new Promise<void>((resolve) => { transaction.oncomplete = () => { resolve() } })
  database.close()
}

const FILES = { 'index.html': '<h1>home</h1>', 'docs/guide.html': '<h1>guide</h1>' }

function site () {
  const store = new Map<string, Uint8Array>()
  const root = buildSite(FILES, store)
  return { store, root, swarm: fakeSwarm(store) }
}

/** A node that answers nothing is given up on within a moment, not at the waits a real one gets. */
const QUICK = { chunkTimeoutMs: 150, feedGuessTimeoutMs: 20, hedgeDelayMs: 10, feedCheckTimeoutMs: 150 }

/** A reader made as the page makes it: indexes in the page's storage, one set for each space, and what it verified kept in the database `name`. */
const readerOver = (fetch: Fetch, name: string, page: IndexStorage = pageStorage()) => {
  const kept = createKeptStore(name)
  const floors = partitionedFeedIndexes(page, { name: `${name}-floors` })
  return { kept, floors, reader: createReader({ fetch, feedIndexes: memoryFeedIndexes(), partitioned: floors, endpoint: A, kept, limits: QUICK }) }
}

/** The spaces that hold a row of feed floors in the database `readerOver` made for `name`, in order of their key. */
async function floorSpacesIn (name: string): Promise<string[]> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(`${name}-floors`)
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error ?? new Error('no database')) }
  })
  const keys = database.objectStoreNames.contains('spaces') ? await asRequest(database.transaction('spaces', 'readonly').objectStore('spaces').getAllKeys()) : []
  database.close()
  return keys.map(String).sort()
}

describe('the Swarm reader keeping what it verified', () => {
  it('opens a visited address again with a node that answers nothing, and only for the space that visited it', async () => {
    const name = freshName()
    const { root, swarm } = site()
    const first = readerOver(swarm.fetch, name)
    expect(await readText(first.reader, root, 'space-one')).toBe('<h1>home</h1>')
    await first.kept.settled()
    expect((await rowsIn(name)).chunks.length).toBeGreaterThan(0)

    // A later run of the page: nothing in memory, a node that answers nothing.
    const node = silentNode()
    const later = readerOver(node.fetch, name)
    expect(await readText(later.reader, root, 'space-one')).toBe('<h1>home</h1>')
    expect(node.asked).toEqual([])
    // The same address in another space is not in the store: the node is asked, and says nothing.
    await expect(readText(later.reader, root, 'space-two')).rejects.toMatchObject({ failure: 'unavailable' })
    expect(node.asked.length).toBeGreaterThan(0)
  })

  it('checks every chunk it reads back against its address, and deletes a row that fails', async () => {
    const name = freshName()
    const { root, swarm, store } = site()
    const first = readerOver(swarm.fetch, name)
    await readText(first.reader, root, 'space-one')
    await first.kept.settled()
    await tamperKept(name)

    // The damaged rows are not served: the page's text is the node's, and the rows are the node's chunks again.
    const again = readerOver(swarm.fetch, name)
    const before = swarm.requests.length
    expect(await readText(again.reader, root, 'space-one')).toBe('<h1>home</h1>')
    expect(swarm.requests.length).toBeGreaterThan(before)
    await again.kept.settled()
    const holding = createKeptStore(name)
    for (const [partition, address] of (await rowsIn(name)).chunks) {
      expect(partition).toBe('space-one')
      expect(await holding.get(partition, address)).toEqual(store.get(address))
    }
  })

  it('makes the check for each chunk a store gives, through the checker it was handed', async () => {
    const name = freshName()
    const { store } = site()
    const [address, chunk] = [...store.entries()][0]!
    const kept = createKeptStore(name)
    const checked: string[] = []
    const checker: ChunkChecker = { verify: async (at, bytes) => { checked.push(at); return checkHere(at, bytes) } }
    const memory = new KeptChunkMemory(kept, checker)
    memory.remember('space-one', address, chunk)
    await kept.settled()
    const fresh = new KeptChunkMemory(createKeptStore(name), checker)
    expect(await fresh.recallKept('space-one', address)).toEqual(chunk)
    expect(checked).toEqual([address])
    expect(await fresh.recallKept('space-two', address)).toBeUndefined()
  })

  it('keeps nothing of a chunk that failed its check', async () => {
    const name = freshName()
    const { root, swarm } = site()
    swarm.tamper(root)
    const lying = readerOver(swarm.fetch, name)
    await expect(readText(lying.reader, root, 'space-one')).rejects.toMatchObject({ failure: 'unverifiable' })
    await lying.kept.settled()
    expect((await rowsIn(name)).chunks.map(([, address]) => address)).not.toContain(root)
  })

  it('opens a followed feed from its kept update with no node, and never reads it older than it was followed', async () => {
    const name = freshName()
    const owner = ownerOf(TEST_KEY)
    const store = new Map<string, Uint8Array>()
    const feedRoot = buildFeedManifest({ owner, topic: TOPIC }, store)
    const updates: Array<{ address: string, chunk: Uint8Array }> = []
    for (let index = 0; index < 2; index++) {
      const root = buildSite({ 'index.html': `update ${String(index)}` }, store)
      const signed = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index, wrapped: legacyUpdate(root, BigInt(index)) })
      store.set(signed.address, signed.chunk)
      updates.push(signed)
    }
    const page = pageStorage()
    const first = readerOver(fakeSwarm(store).fetch, name, page)
    expect(await readText(first.reader, feedRoot, 'space-one')).toBe('update 1')
    await first.kept.settled()
    expect((await rowsIn(name)).updates).toEqual([['space-one', `${owner}/${TOPIC}`]])

    const node = silentNode()
    const offline = readerOver(node.fetch, name, page)
    expect(await readText(offline.reader, feedRoot, 'space-one')).toBe('update 1')

    // A node that only has the first update: the feed was followed to the second, so the page is never the first.
    const olderStore = new Map(store)
    olderStore.delete(updates[1]!.address)
    const older = readerOver(fakeSwarm(olderStore).fetch, name, page)
    expect(await readText(older.reader, feedRoot, 'space-one')).toBe('update 1')
    await older.kept.settled()
    expect((await rowsIn(name)).updates).toEqual([['space-one', `${owner}/${TOPIC}`]])
  })

  it('lets go of what a retired space kept, and keeps what the others did', async () => {
    const name = freshName()
    const { root, swarm } = site()
    const first = readerOver(swarm.fetch, name)
    await readText(first.reader, root, 'space-one')
    await readText(first.reader, root, 'space-two')
    await first.kept.settled()
    first.reader.forget(['space-one'])
    await first.kept.settled()
    expect([...new Set((await rowsIn(name)).chunks.map(([partition]) => partition))]).toEqual(['space-two'])

    const node = silentNode()
    const later = readerOver(node.fetch, name)
    expect(await readText(later.reader, root, 'space-two')).toBe('<h1>home</h1>')
    await expect(readText(later.reader, root, 'space-one')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('leaves no row when every space is retired, as Clear cached data retires them, and a feed then opens as on a fresh profile', async () => {
    const name = freshName()
    const owner = ownerOf(TEST_KEY)
    const store = new Map<string, Uint8Array>()
    const feedRoot = buildFeedManifest({ owner, topic: TOPIC }, store)
    const root = buildSite({ 'index.html': 'feed page' }, store)
    const signed = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index: 0, wrapped: legacyUpdate(root, 0n) })
    store.set(signed.address, signed.chunk)
    const page = pageStorage()
    const first = readerOver(fakeSwarm(store).fetch, name, page)
    expect(await readText(first.reader, feedRoot, 'space-one')).toBe('feed page')
    expect(await readText(first.reader, feedRoot, 'space-two')).toBe('feed page')
    await first.kept.settled()
    await first.floors.settled()
    expect((await rowsIn(name)).chunks.length).toBeGreaterThan(0)
    expect((await rowsIn(name)).updates).toHaveLength(2)
    expect(await floorSpacesIn(name)).toEqual(['space-one', 'space-two'])

    // What the browser does when cached data is cleared: the sender retires every space it ever handed this host.
    const sender = createForgetSender()
    sender.attach('integration:orivon.swarm' as Principal, (spaces) => { first.reader.forget(spaces); return true })
    sender.handed('integration:orivon.swarm' as Principal, 'space-one')
    sender.handed('integration:orivon.swarm' as Principal, 'space-two')
    sender.retiredAll()
    await first.kept.settled()
    await first.floors.settled()
    expect(await rowsIn(name)).toEqual({ chunks: [], updates: [] })
    expect(await floorSpacesIn(name)).toEqual([])

    const node = silentNode()
    const cleared = readerOver(node.fetch, name, page)
    await expect(readText(cleared.reader, feedRoot, 'space-one')).rejects.toMatchObject({ failure: 'unavailable' })
    const fresh = readerOver(silentNode().fetch, freshName())
    const failure = await readText(fresh.reader, feedRoot, 'space-one').catch((error: unknown) => error)
    expect(failure).toMatchObject({ failure: 'unavailable', message: (await readText(cleared.reader, feedRoot, 'space-one').catch((error: unknown) => error) as Error).message })
  })

  it('drops the indexes of the space a Delete retires and no other, and a late write for it puts none back', async () => {
    const name = freshName()
    const owner = ownerOf(TEST_KEY)
    const store = new Map<string, Uint8Array>()
    const feedRoot = buildFeedManifest({ owner, topic: TOPIC }, store)
    const root = buildSite({ 'index.html': 'feed page' }, store)
    const signed = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index: 0, wrapped: legacyUpdate(root, 0n) })
    store.set(signed.address, signed.chunk)
    const page = pageStorage()
    const first = readerOver(fakeSwarm(store).fetch, name, page)
    expect(await readText(first.reader, feedRoot, 'space-one')).toBe('feed page')
    expect(await readText(first.reader, feedRoot, 'space-two')).toBe('feed page')
    await first.kept.settled()

    first.reader.forget(['space-one'])
    await first.kept.settled()
    await first.floors.settled()
    expect(await floorSpacesIn(name)).toEqual(['space-two'])
    expect((await rowsIn(name)).updates).toEqual([['space-two', `${owner}/${TOPIC}`]])

    // A read that was still running for the retired space reaches the store after the Delete: it holds nothing and writes nothing.
    const partitioned = partitionedFeedIndexes(page, { name: `${name}-floors` })
    const late = partitioned.of('space-three')
    late.record(owner, TOPIC, 5n)
    await partitioned.settled()
    expect(await floorSpacesIn(name)).toEqual(['space-three', 'space-two'])
    partitioned.forget(['space-three'])
    late.record(owner, TOPIC, 6n)
    partitioned.of('space-three').record(owner, TOPIC, 7n)
    await partitioned.settled()
    expect(await floorSpacesIn(name)).toEqual(['space-two'])
    expect(await late.highest(owner, TOPIC)).toBeUndefined()

    const restarted = readerOver(silentNode().fetch, name, page)
    expect(await readText(restarted.reader, feedRoot, 'space-two')).toBe('feed page')
    await expect(readText(restarted.reader, feedRoot, 'space-one')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('writes no index for a mount that has no space, and drops the one key every space once shared', async () => {
    const owner = ownerOf(TEST_KEY)
    const store = new Map<string, Uint8Array>()
    const feedRoot = buildFeedManifest({ owner, topic: TOPIC }, store)
    const root = buildSite({ 'index.html': 'feed page' }, store)
    const signed = await signFeedUpdate({ privateKey: TEST_KEY, topic: TOPIC, index: 0, wrapped: legacyUpdate(root, 0n) })
    store.set(signed.address, signed.chunk)
    const page = pageStorage()
    page.setItem('feed-indexes', JSON.stringify({ [`${owner}/${TOPIC}`]: '0' }))
    const reader = readerOver(fakeSwarm(store).fetch, freshName(), page)
    expect([...page.items.keys()]).toEqual([])
    expect(await readText(reader.reader, feedRoot, undefined)).toBe('feed page')
    expect([...page.items.keys()]).toEqual([])
  })

  it('writes nothing queued for a space retired before the write', async () => {
    const name = freshName()
    const { store } = site()
    const [address, chunk] = [...store.entries()][0]!
    const kept = createKeptStore(name)
    const memory = new KeptChunkMemory(kept)
    memory.remember('space-one', address, chunk)
    memory.forget(['space-one'])
    await kept.settled()
    expect((await rowsIn(name)).chunks).toEqual([])
  })

  it('takes nothing written for a space after it was retired, and no other space is refused', async () => {
    const name = freshName()
    const kept = createKeptStore(name)
    const feed = { owner: ownerOf(TEST_KEY), topic: TOPIC }
    const address = (n: number): string => n.toString(16).padStart(64, '0')
    kept.put('space-one', address(1), new Uint8Array([1]))
    await kept.putUpdate('space-one', feed, 1n, new Uint8Array([1]))
    await kept.forget(['space-one'])
    // A read or a mount still running for the deleted site writes after the Delete.
    kept.put('space-one', address(2), new Uint8Array([2]))
    await kept.putUpdate('space-one', feed, 2n, new Uint8Array([2]))
    kept.put('space-two', address(3), new Uint8Array([3]))
    await kept.settled()
    expect(await kept.get('space-one', address(1))).toBeUndefined()
    expect(await kept.get('space-one', address(2))).toBeUndefined()
    expect(await kept.getUpdate('space-one', feed)).toBeUndefined()
    expect(await rowsIn(name)).toEqual({ chunks: [['space-two', address(3)]], updates: [] })
  })

  it('remembers nothing of a chunk read back for a space that was retired while the chunk was being checked', async () => {
    const name = freshName()
    const { store } = site()
    const [address, chunk] = [...store.entries()][0]!
    const kept = createKeptStore(name)
    kept.put('space-one', address, chunk)
    kept.put('space-two', address, chunk)
    await kept.settled()
    let release: () => void = () => {}
    const gate = new Promise<void>((resolve) => { release = resolve })
    const checker: ChunkChecker = { verify: async (at, bytes) => { await gate; return checkHere(at, bytes) } }
    const memory = new KeptChunkMemory(kept, checker)
    // The row is read before the Delete and checked after it.
    const late = memory.recallKept('space-one', address)
    const other = memory.recallKept('space-two', address)
    memory.forget(['space-one'])
    expect(kept.retired('space-one')).toBe(true)
    expect(kept.retired('space-two')).toBe(false)
    release()
    expect(await late).toBeUndefined()
    expect(memory.recall('space-one', address)).toBeUndefined()
    expect(await other).toEqual(chunk)
    expect(memory.recall('space-two', address)).toEqual(chunk)
    await kept.settled()
    expect((await rowsIn(name)).chunks).toEqual([['space-two', address]])
  })

  it('starts no fetch and keeps nothing for a space after it was retired, and no other space is refused', async () => {
    const name = freshName()
    const { store } = site()
    const [address, chunk] = [...store.entries()][0]!
    const kept = createKeptStore(name)
    const memory = new KeptChunkMemory(kept)
    memory.forget(['space-one'])
    let started = 0
    const asked = memory.share('space-one', address, async () => { started++; return chunk })
    await expect(asked.join(new AbortController().signal, () => {})).rejects.toMatchObject({ failure: 'unavailable' })
    expect(started).toBe(0)
    // A fetch of the retired space that ended after the Delete reports its chunk: nothing holds it.
    memory.remember('space-one', address, chunk)
    expect(memory.recall('space-one', address)).toBeUndefined()
    expect(await memory.recallKept('space-one', address)).toBeUndefined()
    memory.remember('space-two', address, chunk)
    const fetched = memory.share('space-two', address, async () => chunk)
    expect(await fetched.join(new AbortController().signal, () => {})).toEqual(chunk)
    await kept.settled()
    expect((await rowsIn(name)).chunks).toEqual([['space-two', address]])
  })

  it('reads nothing for a retired space, from the node or from memory, and keeps no row, while another space reads on', async () => {
    const name = freshName()
    const { root, swarm } = site()
    const first = readerOver(swarm.fetch, name)
    expect(await readText(first.reader, root, 'space-one')).toBe('<h1>home</h1>')
    expect(await readText(first.reader, root, 'space-two')).toBe('<h1>home</h1>')
    await first.kept.settled()
    first.reader.forget(['space-one'])
    const asked = swarm.requests.length
    await expect(readText(first.reader, root, 'space-one')).rejects.toMatchObject({ failure: 'unavailable' })
    expect(swarm.requests).toHaveLength(asked)
    expect(await readText(first.reader, root, 'space-two')).toBe('<h1>home</h1>')
    await first.kept.settled()
    expect([...new Set((await rowsIn(name)).chunks.map(([partition]) => partition))]).toEqual(['space-two'])
  })

  it('remembers only so many retired spaces, the one retired longest ago going first', async () => {
    const name = freshName()
    const kept = createKeptStore(name, indexedDB, { retired: 2 })
    const address = (n: number): string => n.toString(16).padStart(64, '0')
    await kept.forget(['space-one'])
    await kept.forget(['space-two', 'space-three'])
    kept.put('space-one', address(1), new Uint8Array([1]))
    kept.put('space-two', address(2), new Uint8Array([2]))
    kept.put('space-three', address(3), new Uint8Array([3]))
    await kept.settled()
    // The bound let space-one go: a space is retired once and never named again, so nothing writes for it.
    expect((await rowsIn(name)).chunks).toEqual([['space-one', address(1)]])
  })

  it('keeps at most its bound, the oldest written going first, and only chunks of a size a chunk has', async () => {
    const name = freshName()
    const kept = createKeptStore(name, indexedDB, { chunks: 10 })
    const address = (n: number): string => n.toString(16).padStart(64, '0')
    for (let n = 1; n <= 25; n++) kept.put('space-one', address(n), new Uint8Array([n]))
    kept.put('space-one', address(99), new Uint8Array(MAX_CHUNK_BYTES + 1))
    kept.put('space-one', 'not-an-address', new Uint8Array([1]))
    await kept.settled()
    const held = (await rowsIn(name)).chunks.map(([, at]) => at)
    expect(held.length).toBeLessThanOrEqual(10)
    expect(held).toContain(address(25))
    expect(held).not.toContain(address(1))
    expect(held).not.toContain(address(99))
  })

  it('makes its object stores again when the database was made by something else without them', async () => {
    const name = freshName()
    await asRequest(indexedDB.open(name)).then((database) => { database.close() })
    const { root, swarm } = site()
    const first = readerOver(swarm.fetch, name)
    expect(await readText(first.reader, root, 'space-one')).toBe('<h1>home</h1>')
    await first.kept.settled()
    expect((await rowsIn(name)).chunks.length).toBeGreaterThan(0)
  })

  it('keeps nothing and still reads when the page cannot open its storage', async () => {
    const { root, swarm } = site()
    const factory = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const kept = createKeptStore(freshName(), factory)
    const reader = createReader({ fetch: swarm.fetch, feedIndexes: memoryFeedIndexes(), endpoint: A, kept, limits: QUICK })
    expect(await readText(reader, root, 'space-one')).toBe('<h1>home</h1>')
    await kept.settled()
    expect(await kept.get('space-one', root)).toBeUndefined()
  })

  it('answers that nothing was deleted when the page cannot open its storage, so the browser keeps owing the stamps over rows an earlier run left', async () => {
    const factory = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const kept = createKeptStore(freshName(), factory)
    expect(await kept.forget(['space-one'])).toBe(false)
    expect(await kept.forgetAll()).toBe(false)
  })
})
