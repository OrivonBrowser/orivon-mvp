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
import type { IndexStorage } from '../feed-indexes.js'
import { createKeptStore } from '../kept-chunks.js'
import { createReader } from '../row.js'

const SWARM = 'integration:orivon.swarm' as Principal
const ADDRESS = 'a'.repeat(64)
const OTHER_ADDRESS = 'b'.repeat(64)
const FEED = { owner: 'c'.repeat(40), topic: 'd'.repeat(64) }
let made = 0
const freshName = (): string => `swarm-forget-all-${String(++made)}`

function pageStorage (): IndexStorage & { readonly items: Map<string, string> } {
  const items = new Map<string, string>()
  return { items, getItem: (key) => items.get(key) ?? null, setItem: (key, value) => { items.set(key, value) }, removeItem: (key) => { items.delete(key) }, key: (at) => [...items.keys()][at] ?? null, get length () { return items.size } }
}

const recordFor = (reference: string): NameRecord => ({ type: 'contenthash', pointer: { kind: 'swarm', cid: referenceCid(reference) }, provenance: { via: 'address' } })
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
  it('are all gone after a clear, from storage and from a store a running mount holds, and a space made after it keeps its own', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page)
    const running = indexes.of('space-one')
    running.record(FEED.owner, FEED.topic, 4n)
    indexes.of('space-two').record(FEED.owner, FEED.topic, 7n)
    page.items.set('unrelated', 'kept: the page\'s own')
    indexes.forgetAll()
    expect([...page.items.keys()]).toEqual(['unrelated'])
    expect(running.highest(FEED.owner, FEED.topic)).toBeUndefined()
    running.record(FEED.owner, FEED.topic, 9n)
    expect([...page.items.keys()]).toEqual(['unrelated'])
    const fresh = indexes.of('space-new')
    fresh.record(FEED.owner, FEED.topic, 1n)
    expect(fresh.highest(FEED.owner, FEED.topic)).toBe(1n)
    expect(indexes.of('space-one').highest(FEED.owner, FEED.topic)).toBeUndefined()
  })

  it('are dropped by a storage that refuses a removal without the clear throwing', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes({ ...page, removeItem: () => { throw new Error('refused') }, key: page.key, get length () { return page.length } })
    indexes.of('space-one').record(FEED.owner, FEED.topic, 4n)
    expect(() => { indexes.forgetAll() }).not.toThrow()
  })
})

describe('a reader told by the sender that every stamp is retired', () => {
  const FILES = { 'index.html': '<h1>home</h1>' }
  const context = (partition: string | undefined): IntegrationCallContext => ({ depth: 1, deadlineAt: Infinity, signal: new AbortController().signal, progress: () => {}, ...(partition === undefined ? {} : { partition }) }) as unknown as IntegrationCallContext

  function world () {
    const store = new Map<string, Uint8Array>()
    const root = buildSite(FILES, store)
    const swarm = fakeSwarm(store)
    const reader = createReader({ fetch: swarm.fetch, feedIndexes: memoryFeedIndexes(), partitioned: partitionedFeedIndexes(pageStorage()), kept: createKeptStore(freshName()), endpoint: A })
    const get = createGet({ ensure: async () => {}, touch: () => {}, reader, refusal: (reason) => new Error(reason), unavailable: (words) => new Error(words) })
    return { swarm, reader, read: async (partition: string) => text(await get(context(partition), root, '/index.html')) }
  }

  it('asks the node again for every space, though the sender was never handed one: it was asleep, or lost the stamp', async () => {
    const over = world()
    await over.read('space-one')
    await over.read('space-two')
    const asked = over.swarm.requests.length
    await over.read('space-one')
    expect(over.swarm.requests).toHaveLength(asked)
    const sender = createForgetSender()
    sender.attach(SWARM, (spaces, cleared) => { over.reader.forget(spaces, cleared === true); return true })
    sender.retiredAll()
    await over.read('space-one')
    const afterOne = over.swarm.requests.length
    expect(afterOne).toBeGreaterThan(asked)
    await over.read('space-two')
    expect(over.swarm.requests.length).toBeGreaterThan(afterOne)
  })

  it('hears the clear at its next start when it was asleep, before it answers a call', async () => {
    const over = world()
    await over.read('space-one')
    const sender = createForgetSender()
    sender.handed(SWARM, 'space-one', true)
    sender.retiredAll()
    const asked = over.swarm.requests.length
    sender.attach(SWARM, (spaces, cleared) => { over.reader.forget(spaces, cleared === true); return true })
    await over.read('space-one')
    expect(over.swarm.requests.length).toBeGreaterThan(asked)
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
