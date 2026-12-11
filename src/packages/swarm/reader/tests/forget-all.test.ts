// What the Swarm reader lets go of when the browser clears cached data and retires every stamp at once: the chunks, feed updates and feed floors kept for any space, the ones no stamp the sender holds
// names included, and nothing is put back under a stamp from before the clear. The sender (`main/integration-host/forget-sender.ts`) tells a host that was asleep at its next start.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import type { Principal } from '../../../../broker/policy/principal.js'
import { createForgetSender } from '../../../../main/integration-host/forget-sender.js'
import { A, fakeSwarm, text } from '../../../../protocols/swarm/tests/swarm.test-helpers.js'
import { buildSite } from '../../../../../test/apps/swarm-gateway/encode.mjs'
import type { IntegrationCallContext } from '../../../../contracts/index.js'
import { referenceCid } from '../../../../protocols/swarm/reference.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import { createGet } from '../../integration/read.js'
import { memoryFeedIndexes, partitionedFeedIndexes } from '../feed-indexes.js'
import { createKeptStore } from '../kept-chunks.js'
import { rowsIn } from './feed-floors.test-helpers.js'
import { pageStorage } from './page-storage.test-helpers.js'
import { createReader } from '../row.js'
import { swarmContent } from '../../../../protocols/resolution/tests/content-pointers.test-helpers.js'

const SWARM = 'integration:orivon.swarm' as Principal
const ADDRESS = 'a'.repeat(64)
const OTHER_ADDRESS = 'b'.repeat(64)
const FEED = { owner: 'c'.repeat(40), topic: 'd'.repeat(64) }
let made = 0
const freshName = (): string => `swarm-forget-all-${String(++made)}`

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: swarmContent(referenceCid(reference)), provenance: { via: 'address' } })
const bytes = (value: number): Uint8Array => new Uint8Array(32).fill(value)

describe('the chunks and feed updates the reader kept', () => {
  it('are all gone after a clear, for a space nothing named, and the rows queued but not yet written', async () => {
    const store = createKeptStore(freshName())
    store.put('space-one', ADDRESS, bytes(1))
    await store.settled()
    await store.putUpdate('space-two', FEED, 3n, bytes(2))
    store.put('space-three', OTHER_ADDRESS, bytes(3))
    await store.forgetAll()
    expect(await store.get('space-one', ADDRESS)).toBeUndefined()
    expect(await store.get('space-three', OTHER_ADDRESS)).toBeUndefined()
    expect(await store.getUpdate('space-two', FEED)).toBeUndefined()
  })

  it('take nothing more under a stamp from before the clear, and a stamp made after it is kept', async () => {
    const store = createKeptStore(freshName())
    store.put('space-one', ADDRESS, bytes(1))
    await store.settled()
    await store.forgetAll()
    // A mount still running for the old stamp writes after the clear: it is refused.
    store.put('space-one', ADDRESS, bytes(1))
    await store.putUpdate('space-one', FEED, 1n, bytes(1))
    store.put('space-new', ADDRESS, bytes(9))
    await store.settled()
    expect(await store.get('space-one', ADDRESS)).toBeUndefined()
    expect(await store.getUpdate('space-one', FEED)).toBeUndefined()
    expect(await store.get('space-new', ADDRESS)).toEqual(bytes(9))
  })

  it('take nothing more under a retired stamp: a write for a space after its retirement is refused', async () => {
    const store = createKeptStore(freshName())
    store.put('space-one', ADDRESS, bytes(1))
    await store.settled()
    await store.forget(['space-one'])
    store.put('space-one', ADDRESS, bytes(1))
    await store.settled()
    expect(await store.get('space-one', ADDRESS)).toBeUndefined()
  })
})

describe('the feed floors the reader kept', () => {
  it('are all gone after a clear, from the database, the old keys and a store a running mount holds, and a space made after it keeps its own', async () => {
    const name = freshName()
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page, { name })
    const running = indexes.of('space-one')
    running.record(FEED.owner, FEED.topic, 4n)
    indexes.of('space-two').record(FEED.owner, FEED.topic, 7n)
    await indexes.settled()
    expect(await rowsIn(name)).toHaveLength(2)
    page.items.set('unrelated', 'kept: the page\'s own')
    page.items.set('feed-indexes/space-9', JSON.stringify({ [`${FEED.owner}/${FEED.topic}`]: '2' }))
    expect(await indexes.forgetAll()).toBe(true)
    expect([...page.items.keys()]).toEqual(['unrelated'])
    expect(await rowsIn(name)).toEqual([])
    expect(running.highest(FEED.owner, FEED.topic)).toBeUndefined()
    running.record(FEED.owner, FEED.topic, 9n)
    await indexes.settled()
    expect(await rowsIn(name)).toEqual([])
    const fresh = indexes.of('space-new')
    fresh.record(FEED.owner, FEED.topic, 1n)
    expect(await fresh.highest(FEED.owner, FEED.topic)).toBe(1n)
    expect(await indexes.of('space-one').highest(FEED.owner, FEED.topic)).toBeUndefined()
  })

  it('are cleared by a clear whose old keys a storage refuses to remove, without the clear throwing', async () => {
    const name = freshName()
    const page = pageStorage()
    const indexes = partitionedFeedIndexes({ ...page, removeItem: () => { throw new Error('refused') }, key: page.key, get length () { return page.length } }, { name })
    indexes.of('space-one').record(FEED.owner, FEED.topic, 4n)
    await indexes.settled()
    await expect(indexes.forgetAll()).resolves.toBe(true)
    expect(await rowsIn(name)).toEqual([])
  })

  it('are not cleared, and the clear says so, when the database cannot be opened: the browser keeps owing the stamps', async () => {
    const page = pageStorage()
    page.items.set('feed-indexes/space-1', JSON.stringify({ [`${FEED.owner}/${FEED.topic}`]: '4' }))
    const refusing = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const indexes = partitionedFeedIndexes(page, { factory: refusing })
    await expect(indexes.forgetAll()).resolves.toBe(false)
    expect([...page.items.keys()]).toEqual([])
  })
})

describe('the feed floors of the two pages of the Swarm package, which keep their floors in one database', () => {
  it('hold no floor of a space once both were told of a clear, though one of them held a floor open when the other cleared', async () => {
    const name = freshName()
    const reader = partitionedFeedIndexes(pageStorage(), { name })
    const node = partitionedFeedIndexes(pageStorage(), { name })
    const onNode = node.of('space-one')
    onNode.record(FEED.owner, FEED.topic, 4n)
    await node.settled()
    // The node's page holds the floor open; the reader's page is told of the clear first and commits it.
    expect(await node.of('space-one').highest(FEED.owner, FEED.topic)).toBe(4n)
    expect(await reader.forgetAll()).toBe(true)
    expect(await rowsIn(name)).toEqual([])
    // The browser owes the clear to the node's page until it answers, and it does, true, once its own delete committed.
    expect(await node.forgetAll()).toBe(true)
    onNode.record(FEED.owner, FEED.topic, 9n)
    await node.settled()
    await reader.settled()
    expect(await rowsIn(name)).toEqual([])
  })
})

describe('a reader told by the sender that every stamp is retired', () => {
  const FILES = { 'index.html': '<h1>home</h1>' }
  const context = (partition: string | undefined): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {}, ...(partition === undefined ? {} : { partition }) }) as unknown as IntegrationCallContext

  /**
   * A reader over a node that serves one site. `earlier` makes the reader of a restart of the page: the same node and the same page storage, a new memory, and no space it was asked about, so the stamps the
   * rows of the earlier run are kept under are ones this reader has no knowledge of.
   */
  function world (earlier?: { readonly name: string, readonly files: Map<string, Uint8Array>, readonly root: ReturnType<typeof buildSite>, readonly swarm: ReturnType<typeof fakeSwarm> }) {
    const files = earlier?.files ?? new Map<string, Uint8Array>()
    const root = earlier?.root ?? buildSite(FILES, files)
    const swarm = earlier?.swarm ?? fakeSwarm(files)
    const name = earlier?.name ?? freshName()
    const kept = createKeptStore(name)
    const reader = createReader({ fetch: swarm.fetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(pageStorage(), { name: `${name}-floors` }), kept, endpoint: A })
    const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: (reason) => new Error(reason), limit: (reason) => new Error(reason), unavailable: (words) => new Error(words) })
    return { name, files, root, swarm, kept, reader, read: async (partition: string) => text(await get(context(partition), root, '/index.html')) }
  }

  it('asks the node again for every space, though the sender was never handed one: it was asleep, or lost the stamp', async () => {
    const before = world()
    await before.read('space-one')
    await before.read('space-two')
    await before.kept.settled()
    const asked = before.swarm.requests.length
    await before.read('space-one')
    expect(before.swarm.requests).toHaveLength(asked)
    // The page started again: the sender knows no stamp of it, and the reader was asked about neither space.
    const over = world(before)
    const sender = createForgetSender()
    sender.attach(SWARM, (spaces, cleared) => { over.reader.forget(spaces, cleared === true); return true })
    sender.retiredAll()
    await over.kept.settled()
    await over.read('space-one')
    const afterOne = over.swarm.requests.length
    expect(afterOne).toBeGreaterThan(asked)
    await over.read('space-two')
    expect(over.swarm.requests.length).toBeGreaterThan(afterOne)
  })

  it('hears the clear at its next start when it was asleep, before it answers a call', async () => {
    const before = world()
    await before.read('space-one')
    await before.kept.settled()
    const over = world(before)
    const sender = createForgetSender()
    // The only stamp the sender holds is one the reader keeps nothing under: only the clear reaches the rows of the other.
    sender.handed(SWARM, 'space-elsewhere', { keeping: true })
    sender.retiredAll()
    const asked = over.swarm.requests.length
    sender.attach(SWARM, (spaces, cleared) => { over.reader.forget(spaces, cleared === true); return true })
    await over.kept.settled()
    await over.read('space-one')
    expect(over.swarm.requests.length).toBeGreaterThan(asked)
  })

  it('refuses a read in a space it has retired, and asks the node for nothing, since a stamp is never named again once the browser retired it', async () => {
    const over = world()
    await over.read('space-one')
    const asked = over.swarm.requests.length
    await over.reader.forget([], true)
    await expect(over.read('space-one')).rejects.toThrow('deleted')
    expect(over.swarm.requests).toHaveLength(asked)
  })
})

describe('the reader\'s answer to the browser, which waits for the delete to commit', () => {
  const brokenStore = (deleted: boolean) => ({ ...createKeptStore(freshName()), forget: async () => deleted, forgetAll: async () => deleted })

  it('fulfils once the store committed a delete of retired spaces, and of every space', async () => {
    const reader = createReader({ kept: createKeptStore(freshName()), feedIndexes: memoryFeedIndexes(), endpoint: A })
    await expect(reader.forget(['space-one'])).resolves.toBeUndefined()
    await expect(reader.forget([], true)).resolves.toBeUndefined()
  })

  it('rejects when the store could not delete, so the browser keeps owing the stamps', async () => {
    const reader = createReader({ kept: brokenStore(false), feedIndexes: memoryFeedIndexes(), endpoint: A })
    await expect(reader.forget(['space-one'])).rejects.toThrow('not deleted')
    await expect(reader.forget([], true)).rejects.toThrow('not deleted')
  })

  it('rejects when the feed floors could not be deleted, though the chunks were, so the browser keeps owing the stamps', async () => {
    const refusing = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const reader = createReader({ kept: createKeptStore(freshName()), feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(pageStorage(), { factory: refusing }), endpoint: A })
    await expect(reader.forget(['space-one'])).rejects.toThrow('not deleted')
    await expect(reader.forget([], true)).rejects.toThrow('not deleted')
  })

  it('drops what is held in memory before the delete commits', async () => {
    const store = createKeptStore(freshName())
    store.put('space-one', ADDRESS, bytes(1))
    const forgot = store.forget(['space-one'])
    store.put('space-one', ADDRESS, bytes(1))
    expect(await forgot).toBe(true)
    await store.settled()
    expect(await store.get('space-one', ADDRESS)).toBeUndefined()
  })
})
