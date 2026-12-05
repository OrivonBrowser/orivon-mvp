// The newest index seen of each feed in each space: kept under the space's own key, dropped with the space, and aged out when a space is never retired, so the storage of the page holds a bounded
// number of spaces however many a page frames.
import { describe, expect, it } from 'vitest'
import { partitionedFeedIndexes } from '../feed-indexes.js'
import { pageStorage } from './page-storage.test-helpers.js'

const OWNER = 'a'.repeat(40)
const TOPIC = 'b'.repeat(64)
const LIST = 'feed-indexes-spaces'
const keysOf = (page: { readonly items: Map<string, string> }): string[] => [...page.items.keys()].sort()
const listed = (page: { readonly items: Map<string, string> }): unknown => JSON.parse(page.items.get(LIST) ?? 'null')

describe('the feed indexes the Swarm reader keeps for each space', () => {
  it('keeps the newest index of a feed for its space alone, across a restart', () => {
    const page = pageStorage()
    const first = partitionedFeedIndexes(page)
    first.of('space-one').record(OWNER, TOPIC, 3n)
    first.of('space-one').record(OWNER, TOPIC, 2n)
    expect(first.of('space-one').highest(OWNER, TOPIC)).toBe(3n)
    expect(first.of('space-two').highest(OWNER, TOPIC)).toBeUndefined()
    expect(partitionedFeedIndexes(page).of('space-one').highest(OWNER, TOPIC)).toBe(3n)
  })

  it('lets go of the space written longest ago when more spaces than its bound hold an index', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page, { spaces: 3 })
    for (const space of ['space-1', 'space-2', 'space-3', 'space-4', 'space-5']) indexes.of(space).record(OWNER, TOPIC, 1n)
    expect(keysOf(page)).toEqual([LIST, 'feed-indexes/space-3', 'feed-indexes/space-4', 'feed-indexes/space-5'])
    expect(listed(page)).toEqual(['space-3', 'space-4', 'space-5'])
    expect(indexes.of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
    expect(indexes.of('space-5').highest(OWNER, TOPIC)).toBe(1n)
    expect(partitionedFeedIndexes(page, { spaces: 3 }).of('space-2').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('counts a write as the newest, and a record that changes nothing as no write', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page, { spaces: 3 })
    for (const space of ['space-1', 'space-2', 'space-3']) indexes.of(space).record(OWNER, TOPIC, 1n)
    indexes.of('space-1').record(OWNER, TOPIC, 2n)
    indexes.of('space-3').record(OWNER, TOPIC, 1n)
    expect(listed(page)).toEqual(['space-2', 'space-3', 'space-1'])
    indexes.of('space-4').record(OWNER, TOPIC, 1n)
    expect(listed(page)).toEqual(['space-3', 'space-1', 'space-4'])
    expect(page.items.has('feed-indexes/space-2')).toBe(false)
  })

  it('writes again under a space that was let go of, and lets go of another in its place', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page, { spaces: 2 })
    const first = indexes.of('space-1')
    first.record(OWNER, TOPIC, 1n)
    indexes.of('space-2').record(OWNER, TOPIC, 1n)
    indexes.of('space-3').record(OWNER, TOPIC, 1n)
    expect(page.items.has('feed-indexes/space-1')).toBe(false)
    // A mount that still holds the store of the space it lost reads on and writes: the space is listed again, so the bound holds.
    first.record(OWNER, TOPIC, 2n)
    expect(keysOf(page)).toEqual([LIST, 'feed-indexes/space-1', 'feed-indexes/space-3'])
    expect(listed(page)).toEqual(['space-3', 'space-1'])
  })

  it('finds the list again after a restart, and takes a key the list lacks as the oldest', () => {
    const page = pageStorage()
    const before = partitionedFeedIndexes(page, { spaces: 4 })
    before.of('space-1').record(OWNER, TOPIC, 1n)
    before.of('space-2').record(OWNER, TOPIC, 1n)
    // Keys an earlier run wrote with no list, and a list that names a space whose key is gone.
    page.setItem('feed-indexes/stray-1', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem('feed-indexes/stray-2', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem(LIST, JSON.stringify(['gone', 'space-1', 'space-2']))
    const after = partitionedFeedIndexes(page, { spaces: 3 })
    expect(listed(page)).toEqual(['stray-2', 'space-1', 'space-2'])
    expect(keysOf(page)).toEqual([LIST, 'feed-indexes/space-1', 'feed-indexes/space-2', 'feed-indexes/stray-2'])
    expect(after.of('space-1').highest(OWNER, TOPIC)).toBe(1n)
    expect(after.of('stray-1').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('leaves no key, the list included, when every space is retired, and a space retired takes no more', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page)
    const spaces = Array.from({ length: 10 }, (_, n) => `space-${String(n)}`)
    const stores = spaces.map((space) => indexes.of(space))
    for (const store of stores) store.record(OWNER, TOPIC, 1n)
    expect(page.items.size).toBe(spaces.length + 1)
    indexes.forget(spaces)
    expect([...page.items.keys()]).toEqual([])
    for (const store of stores) {
      store.record(OWNER, TOPIC, 2n)
      expect(store.highest(OWNER, TOPIC)).toBeUndefined()
    }
    expect([...page.items.keys()]).toEqual([])
  })

  it('drops the retired space from the list and keeps the others', () => {
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page)
    for (const space of ['space-1', 'space-2', 'space-3']) indexes.of(space).record(OWNER, TOPIC, 1n)
    indexes.forget(['space-2'])
    expect(listed(page)).toEqual(['space-1', 'space-3'])
    expect(keysOf(page)).toEqual([LIST, 'feed-indexes/space-1', 'feed-indexes/space-3'])
  })

  it('keeps an index for the run when the storage refuses a write, and does not throw', () => {
    const page = pageStorage()
    const refusing = { ...page, setItem: () => { throw new Error('the quota is full') } }
    const indexes = partitionedFeedIndexes(refusing, { spaces: 2 })
    const store = indexes.of('space-1')
    expect(() => { store.record(OWNER, TOPIC, 5n) }).not.toThrow()
    expect(store.highest(OWNER, TOPIC)).toBe(5n)
    expect(() => { indexes.forget(['space-1']) }).not.toThrow()
  })
})
