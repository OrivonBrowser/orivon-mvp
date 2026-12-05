// The newest index seen of each feed in each space: kept as the space's own row in the page's IndexedDB, dropped with the space, and aged out when a space is never retired, so the storage of the page holds a
// bounded number of rows and floors however many spaces a page frames, and one page that frames many spaces leaves the floors of the others in place until it passes a bound of tens of thousands.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { partitionedFeedIndexes } from '../feed-indexes.js'
import { request } from '../kept-chunks.js'
import { pageStorage } from './page-storage.test-helpers.js'

const OWNER = 'a'.repeat(40)
const TOPIC = 'b'.repeat(64)
const topicOf = (n: number): string => n.toString(16).padStart(64, '0')

let made = 0
const freshName = (): string => `swarm-floors-test-${String(++made)}`

/** The rows of the database `name`, the one written longest ago first. */
async function rowsIn (name: string): Promise<Array<{ readonly space: string, readonly feeds: Record<string, string> }>> {
  const database = await new Promise<IDBDatabase>((resolve, reject) => {
    const opening = indexedDB.open(name)
    opening.onsuccess = () => { resolve(opening.result) }
    opening.onerror = () => { reject(opening.error ?? new Error('no database')) }
  })
  const store = database.transaction('spaces', 'readonly').objectStore('spaces')
  const keys = await request(store.getAllKeys())
  const values = await request(store.getAll()) as Array<{ feeds: Record<string, string>, at: number }>
  database.close()
  return keys.map((key, at) => ({ space: String(key), feeds: values[at]!.feeds, at: values[at]!.at })).sort((a, b) => a.at - b.at).map(({ space, feeds }) => ({ space, feeds }))
}
const spacesIn = async (name: string): Promise<string[]> => (await rowsIn(name)).map((row) => row.space)

describe('the feed indexes the Swarm reader keeps for each space', () => {
  it('keeps the newest index of a feed for its space alone, across a restart', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-one').record(OWNER, TOPIC, 3n)
    first.of('space-one').record(OWNER, TOPIC, 2n)
    expect(await first.of('space-one').highest(OWNER, TOPIC)).toBe(3n)
    expect(await first.of('space-two').highest(OWNER, TOPIC)).toBeUndefined()
    await first.settled()
    const restarted = partitionedFeedIndexes(pageStorage(), { name })
    expect(await restarted.of('space-one').highest(OWNER, TOPIC)).toBe(3n)
    expect(await restarted.of('space-two').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('answers a floor it has not read yet with a promise, so a floor is never taken for none', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-one').record(OWNER, TOPIC, 9n)
    await first.settled()
    const answer = partitionedFeedIndexes(pageStorage(), { name }).of('space-one').highest(OWNER, TOPIC)
    expect(answer).toBeInstanceOf(Promise)
    expect(await answer).toBe(9n)
  })

  it('leaves the floor of another space in place when calls carry more spaces than the first bound held', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    indexes.of('another-site').record(OWNER, TOPIC, 5n)
    for (let n = 0; n < 129; n++) indexes.of(`framed-${String(n)}`).record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect((await spacesIn(name)).length).toBe(130)
    const restarted = partitionedFeedIndexes(pageStorage(), { name })
    expect(await restarted.of('another-site').highest(OWNER, TOPIC)).toBe(5n)
    expect(await restarted.of('framed-0').highest(OWNER, TOPIC)).toBe(1n)
    expect(lines).toEqual([])
  })

  it('lets go of the space written longest ago when more spaces than its bound hold an index', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    for (const space of ['space-1', 'space-2', 'space-3', 'space-4', 'space-5']) indexes.of(space).record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-3', 'space-4', 'space-5'])
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
    expect(await indexes.of('space-5').highest(OWNER, TOPIC)).toBe(1n)
    expect(await partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } }).of('space-2').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('says once, in counts alone, that it let go of floors past its bound', async () => {
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name: freshName(), bounds: { spaces: 3 }, log: (line) => { lines.push(line) } })
    for (const space of ['space-1', 'space-2', 'space-3', 'space-4', 'space-5', 'space-6']) indexes.of(space).record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/past the bound of 3 spaces and 131072 floors, 1 spaces written longest ago and 1 floors in all were let go, the fullest rows first; 3 spaces and 3 floors are held/)
    expect(lines[0]).not.toContain('space-')
    expect(lines[0]).not.toContain(OWNER)
    expect(lines[0]).not.toContain(TOPIC)
  })

  it('holds the floors in all rows to a bound as well, taking the oldest floors of the fullest rows first', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { floors: 4 }, log: (line) => { lines.push(line) } })
    for (const n of [1, 2, 3]) indexes.of('space-1').record(OWNER, topicOf(n), 1n)
    for (const n of [4, 5, 6]) indexes.of('space-2').record(OWNER, topicOf(n), 1n)
    await indexes.settled()
    const rows = await rowsIn(name)
    expect(rows.map((row) => [row.space, Object.keys(row.feeds).map((feed) => feed.slice(41))])).toEqual([
      ['space-1', [topicOf(2), topicOf(3)]],
      ['space-2', [topicOf(5), topicOf(6)]]
    ])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toContain('0 spaces written longest ago and 1 floors in all were let go')
    // The row just written is the fullest alone: it loses its own oldest floor, and keeps the one it was written for.
    const alone = freshName()
    const only = partitionedFeedIndexes(pageStorage(), { name: alone, bounds: { floors: 2 } })
    for (const n of [1, 2, 3]) only.of('space-1').record(OWNER, topicOf(n), 1n)
    await only.settled()
    expect(Object.keys((await rowsIn(alone))[0]!.feeds).map((feed) => feed.slice(41))).toEqual([topicOf(2), topicOf(3)])
    expect(await only.of('space-1').highest(OWNER, topicOf(3))).toBe(1n)
    expect(await only.of('space-1').highest(OWNER, topicOf(1))).toBeUndefined()
  })

  it('never takes a floor from a site that follows few feeds while a fuller site holds more, however many feeds the fuller one follows', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { floors: 12 } })
    indexes.of('quiet').record(OWNER, topicOf(0), 7n)
    // Two sites that follow many feeds each: the floors pass the bound many times over, and each time the fuller of them loses.
    for (let n = 1; n <= 10; n++) {
      indexes.of('busy-1').record(OWNER, topicOf(n), 1n)
      indexes.of('busy-2').record(OWNER, topicOf(100 + n), 1n)
    }
    await indexes.settled()
    const rows = await rowsIn(name)
    expect(rows.map((row) => row.space).sort()).toEqual(['busy-1', 'busy-2', 'quiet'])
    expect(rows.find((row) => row.space === 'quiet')!.feeds).toEqual({ [`${OWNER}/${topicOf(0)}`]: '7' })
    expect(rows.reduce((sum, row) => sum + Object.keys(row.feeds).length, 0)).toBe(12)
    expect(await partitionedFeedIndexes(pageStorage(), { name }).of('quiet').highest(OWNER, topicOf(0))).toBe(7n)
  })

  it('holds one bound between the reader\'s page and the node\'s page, which share the database, and writes each row at the newest moment', async () => {
    const name = freshName()
    const reader = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    const node = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    reader.of('space-1').record(OWNER, TOPIC, 1n)
    await reader.settled()
    node.of('space-2').record(OWNER, TOPIC, 1n)
    await node.settled()
    reader.of('space-3').record(OWNER, TOPIC, 1n)
    await reader.settled()
    node.of('space-4').record(OWNER, TOPIC, 1n)
    await node.settled()
    reader.of('space-5').record(OWNER, TOPIC, 1n)
    await reader.settled()
    expect(await spacesIn(name)).toEqual(['space-3', 'space-4', 'space-5'])
  })

  it('counts a write as the newest, and a record that changes nothing as no write', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    for (const space of ['space-1', 'space-2', 'space-3']) indexes.of(space).record(OWNER, TOPIC, 1n)
    indexes.of('space-1').record(OWNER, TOPIC, 2n)
    indexes.of('space-3').record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-2', 'space-3', 'space-1'])
    indexes.of('space-4').record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-3', 'space-1', 'space-4'])
  })

  it('writes again under a space that was let go of, and lets go of another in its place', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 2 } })
    const first = indexes.of('space-1')
    first.record(OWNER, TOPIC, 1n)
    indexes.of('space-2').record(OWNER, TOPIC, 1n)
    indexes.of('space-3').record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-2', 'space-3'])
    // A mount that still holds the store of the space it lost reads on and writes: the row is made again, so the bound holds.
    first.record(OWNER, TOPIC, 2n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-3', 'space-1'])
  })

  it('keeps the higher index when another page of the same origin wrote a higher one', async () => {
    const name = freshName()
    const slow = partitionedFeedIndexes(pageStorage(), { name })
    expect(await slow.of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
    const quick = partitionedFeedIndexes(pageStorage(), { name })
    quick.of('space-1').record(OWNER, TOPIC, 8n)
    await quick.settled()
    slow.of('space-1').record(OWNER, TOPIC, 3n)
    await slow.settled()
    expect((await rowsIn(name))[0]!.feeds).toEqual({ [`${OWNER}/${TOPIC}`]: '8' })
  })

  it('takes the higher floor the other page saved into the floors it holds open, when it raises one, and never answers below it afterwards', async () => {
    const name = freshName()
    const lines: string[] = []
    const first = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const second = partitionedFeedIndexes(pageStorage(), { name })
    // The first page holds the floors of the space open, at 5 and with one feed the second page does not know.
    expect(await first.of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
    first.of('space-1').record(OWNER, TOPIC, 5n)
    await first.settled()
    // The second page saves 9, and a feed the first page holds no floor for.
    second.of('space-1').record(OWNER, TOPIC, 9n)
    second.of('space-1').record(OWNER, topicOf(2), 4n)
    await second.settled()
    first.of('space-1').record(OWNER, TOPIC, 7n)
    await first.settled()
    expect((await rowsIn(name))[0]!.feeds).toEqual({ [`${OWNER}/${topicOf(2)}`]: '4', [`${OWNER}/${TOPIC}`]: '9' })
    expect(await first.of('space-1').highest(OWNER, TOPIC)).toBe(9n)
    expect(await first.of('space-1').highest(OWNER, topicOf(2))).toBe(4n)
    expect(lines).toEqual([])
  })

  it('answers a space held open at the higher of its floor and its row, so a floor the other page committed is never answered below, whether this page followed the feed or not', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    const second = partitionedFeedIndexes(pageStorage(), { name })
    // The first page holds the space open: with the floor 5 of one feed, and with no floor of another.
    first.of('space-1').record(OWNER, TOPIC, 5n)
    await first.settled()
    expect(await first.of('space-1').highest(OWNER, topicOf(2))).toBeUndefined()
    // The second page commits 9 for the feed the first followed, and 4 for the feed it never did.
    second.of('space-1').record(OWNER, TOPIC, 9n)
    second.of('space-1').record(OWNER, topicOf(2), 4n)
    await second.settled()
    expect(await first.of('space-1').highest(OWNER, TOPIC)).toBe(9n)
    expect(await first.of('space-1').highest(OWNER, topicOf(2))).toBe(4n)
    // A floor this page raised and no write has committed is still answered when the row holds a lower one.
    first.of('space-1').record(OWNER, TOPIC, 12n)
    expect(await first.of('space-1').highest(OWNER, TOPIC)).toBe(12n)
  })

  it('answers unavailable when the row of a space held open cannot be read, and answers its floor at the next read', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const store = indexes.of('space-1')
    // Reading the space holds it open, with the floor 5 once it is raised.
    expect(await store.highest(OWNER, TOPIC)).toBeUndefined()
    store.record(OWNER, TOPIC, 5n)
    await indexes.settled()
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => { throw new Error('the row cannot be read') })
    try {
      await expect(store.highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    } finally {
      reading.mockRestore()
    }
    expect(lines.filter((line) => line.includes('a row could not be read'))).toHaveLength(1)
    expect(await store.highest(OWNER, TOPIC)).toBe(5n)
  })

  it('holds the bound between the pages when they write at once', async () => {
    const name = freshName()
    const reader = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    const node = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 } })
    for (let n = 0; n < 8; n++) {
      reader.of(`reader-${String(n)}`).record(OWNER, TOPIC, 1n)
      node.of(`node-${String(n)}`).record(OWNER, TOPIC, 1n)
    }
    await Promise.all([reader.settled(), node.settled()])
    expect((await spacesIn(name)).length).toBe(3)
  })

  it('takes in the indexes the old store kept in the page\'s localStorage, once, and removes them', async () => {
    const name = freshName()
    const page = pageStorage()
    page.setItem('feed-indexes', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '1' }))
    page.setItem('feed-indexes/space-1', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem('feed-indexes-spaces', JSON.stringify(['gone', 'space-1']))
    const indexes = partitionedFeedIndexes(page, { name })
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBe(4n)
    await indexes.settled()
    expect([...page.items.keys()]).toEqual([])
    expect(await spacesIn(name)).toEqual(['space-1'])
    expect(await partitionedFeedIndexes(page, { name }).of('space-1').highest(OWNER, TOPIC)).toBe(4n)
  })

  it('takes in a space the old list lacks as the oldest, and lets go of the oldest when the old store held more than the bound', async () => {
    const name = freshName()
    const page = pageStorage()
    for (const space of ['stray-1', 'stray-2', 'space-1', 'space-2']) page.setItem(`feed-indexes/${space}`, JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem('feed-indexes-spaces', JSON.stringify(['gone', 'space-1', 'space-2']))
    const indexes = partitionedFeedIndexes(page, { name, bounds: { spaces: 3 } })
    await indexes.of('space-1').highest(OWNER, TOPIC)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['stray-2', 'space-1', 'space-2'])
    expect(await indexes.of('stray-1').highest(OWNER, TOPIC)).toBeUndefined()
    expect([...page.items.keys()]).toEqual([])
  })

  it('leaves the old store as it was when the page has no IndexedDB, so the next run takes it in', async () => {
    const page = pageStorage()
    page.setItem('feed-indexes/space-1', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    const refusing = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const indexes = partitionedFeedIndexes(page, { factory: refusing })
    await expect(indexes.of('space-1').highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    await indexes.settled()
    expect([...page.items.keys()]).toEqual(['feed-indexes/space-1'])
  })

  it('leaves no row when every space is retired, and a space retired takes no more', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    const spaces = Array.from({ length: 10 }, (_, n) => `space-${String(n)}`)
    const stores = spaces.map((space) => indexes.of(space))
    for (const store of stores) store.record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect((await rowsIn(name)).length).toBe(spaces.length)
    indexes.forget(spaces)
    await indexes.settled()
    expect(await rowsIn(name)).toEqual([])
    for (const store of stores) {
      store.record(OWNER, TOPIC, 2n)
      expect(await store.highest(OWNER, TOPIC)).toBeUndefined()
    }
    await indexes.settled()
    expect(await rowsIn(name)).toEqual([])
  })

  it('drops the retired space and keeps the others, and counts what it holds again after the retirement', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, bounds: { spaces: 3 }, log: (line) => { lines.push(line) } })
    for (const space of ['space-1', 'space-2', 'space-3']) indexes.of(space).record(OWNER, TOPIC, 1n)
    await indexes.settled()
    indexes.forget(['space-2'])
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-1', 'space-3'])
    // Two rows are held, so one more makes three: nothing is let go of.
    indexes.of('space-4').record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-1', 'space-3', 'space-4'])
    expect(lines).toEqual([])
  })

  it('answers unavailable, never none, while the database cannot be opened, and reads the old floors once it can', async () => {
    const page = pageStorage()
    page.setItem('feed-indexes/space-1', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    const lines: string[] = []
    let refusing = true
    const flaky = {
      open: (name: string, version?: number) => {
        if (refusing) throw new Error('the quota is full')
        return indexedDB.open(name, version)
      },
      deleteDatabase: (name: string) => indexedDB.deleteDatabase(name)
    } as unknown as IDBFactory
    const indexes = partitionedFeedIndexes(page, { factory: flaky, name: freshName(), log: (line) => { lines.push(line) } })
    const store = indexes.of('space-1')
    expect(() => { store.record(OWNER, TOPIC, 5n) }).not.toThrow()
    await expect(store.highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    await expect(store.highest(OWNER, TOPIC)).rejects.toMatchObject({ failure: 'unavailable' })
    expect(() => { indexes.forget(['space-2']) }).not.toThrow()
    await indexes.settled()
    // The old floors stay where they were, and the failure is said once, with no space or feed in it.
    expect([...page.items.keys()]).toEqual(['feed-indexes/space-1'])
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/could not be opened/)
    expect(lines[0]).not.toMatch(/space-1|[ab]{40}/)
    // The next read opens it again, with the old floors taken in: the floor answered is the higher of the old one (4) and the one raised while the database was shut (5), never the lower alone.
    refusing = false
    expect(await store.highest(OWNER, TOPIC)).toBe(5n)
    await indexes.settled()
    expect([...page.items.keys()]).toEqual([])
  })

  it('opens the database again at the next use when its connection was closed, and answers unavailable while it cannot be opened', async () => {
    const name = freshName()
    const connections: IDBDatabase[] = []
    let refusing = false
    const factory = {
      open: (target: string, version?: number) => {
        if (refusing) throw new Error('the storage is gone')
        const opening = indexedDB.open(target, version)
        opening.addEventListener('success', () => { connections.push(opening.result) })
        return opening
      },
      deleteDatabase: (target: string) => indexedDB.deleteDatabase(target)
    } as unknown as IDBFactory
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { factory, name, log: (line) => { lines.push(line) } })
    indexes.of('space-1').record(OWNER, TOPIC, 7n)
    await indexes.settled()
    expect(connections).toHaveLength(1)
    // The browser closes the connection of a page whose storage it cleared or lost.
    const [closed] = connections
    closed!.close()
    closed!.onclose?.call(closed!, new Event('close'))
    refusing = true
    await expect(indexes.of('space-2').highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    expect(lines.filter((line) => line.includes('could not be opened'))).toHaveLength(1)
    refusing = false
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBe(7n)
    expect(connections).toHaveLength(2)
  })

  it('lets go of its connection when another page deletes the database, so the delete is not held up, and makes the database again at the next use', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    indexes.of('space-1').record(OWNER, TOPIC, 7n)
    await indexes.settled()
    await new Promise<void>((resolve, reject) => {
      const deleting = indexedDB.deleteDatabase(name)
      deleting.onsuccess = () => { resolve() }
      deleting.onerror = () => { reject(new Error('the delete failed')) }
      deleting.onblocked = () => { reject(new Error('the delete was held up by a connection that stayed open')) }
    })
    // The database is made again and answers: no row of it is left, and a row is written to it.
    expect(await indexes.of('space-2').highest(OWNER, TOPIC)).toBeUndefined()
    indexes.of('space-2').record(OWNER, TOPIC, 2n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-2'])
    // The floor this page raised for the other space is held in memory, so deleting its row does not lower it.
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBe(7n)
  })

  it('answers unavailable when a row cannot be read, caches no empty floors for it, and reads the row at the next read', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-1').record(OWNER, TOPIC, 7n)
    await first.settled()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    // Opens the database first, so the failure below is the read of the row alone.
    indexes.of('other').record(OWNER, TOPIC, 1n)
    await indexes.settled()
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => { throw new Error('the row cannot be read') })
    try {
      await expect(indexes.of('space-1').highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    } finally {
      reading.mockRestore()
    }
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/a row could not be read/)
    // Nothing was cached for the space by the failure: the row is read again, and its floor is the one kept.
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBe(7n)
  })

  it('says once that a row could not be written, and keeps the floors raised in memory for the run', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const store = indexes.of('space-1')
    expect(await store.highest(OWNER, TOPIC)).toBeUndefined()
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      store.record(OWNER, TOPIC, 5n)
      store.record(OWNER, TOPIC, 6n)
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatch(/a row could not be written, so the floors raised for it are kept in memory, its space is held open/)
    expect(await store.highest(OWNER, TOPIC)).toBe(6n)
  })

  it('keeps a floor whose write failed in memory when other spaces are read, and answers it, never the older row', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const store = indexes.of('space-1')
    store.record(OWNER, TOPIC, 3n)
    await indexes.settled()
    expect(await store.highest(OWNER, TOPIC)).toBe(3n)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      store.record(OWNER, TOPIC, 5n)
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    // Spaces enough to let go of the one held open longest.
    for (let n = 0; n < 300; n++) await indexes.of(`other-${String(n)}`).highest(OWNER, TOPIC)
    expect(await store.highest(OWNER, TOPIC)).toBe(5n)
    expect(lines.filter((line) => line.includes('could not be written'))).toHaveLength(1)
    // Written once the database takes it, and then held like any other space.
    store.record(OWNER, TOPIC, 6n)
    await indexes.settled()
    expect((await rowsIn(name)).find((row) => row.space === 'space-1')!.feeds).toEqual({ [`${OWNER}/${TOPIC}`]: '6' })
  })

  it('keeps a floor whose write failed in memory when the space was let go of from memory before it was raised, and answers it, never the older row', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    const store = indexes.of('space-1')
    store.record(OWNER, TOPIC, 3n)
    await indexes.settled()
    // Spaces enough to let go of the one held open longest: the space of the store is no longer held.
    for (let n = 0; n < 300; n++) await indexes.of(`other-${String(n)}`).highest(OWNER, TOPIC)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      store.record(OWNER, TOPIC, 5n)
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    expect(lines.filter((line) => line.includes('could not be written'))).toHaveLength(1)
    // The older row holds 3: a feed read at it would accept an update below the one this page has seen.
    expect(await store.highest(OWNER, TOPIC)).toBe(5n)
    store.record(OWNER, TOPIC, 6n)
    await indexes.settled()
    expect((await rowsIn(name)).find((row) => row.space === 'space-1')!.feeds).toEqual({ [`${OWNER}/${TOPIC}`]: '6' })
  })

  it('keeps the floor of a record whose row cannot be read in memory, unwritten, and answers it, never the older row, until a write of it commits', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-1').record(OWNER, TOPIC, 3n)
    await first.settled()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    // Opens the database first, so the failures below are the row and its write alone.
    await indexes.of('opened').highest(OWNER, TOPIC)
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => { throw new Error('the row cannot be read') })
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      indexes.of('space-1').record(OWNER, TOPIC, 5n)
      await indexes.settled()
    } finally {
      reading.mockRestore()
      writing.mockRestore()
    }
    expect(lines.filter((line) => line.includes('a row could not be read'))).toHaveLength(1)
    // The row holds 3 and the floor raised is 5: a feed read at the row would accept an update below the one this page has seen.
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBe(5n)
    // A later raise writes the floors held, the one kept included, and the row is the higher of them.
    indexes.of('space-1').record(OWNER, topicOf(2), 1n)
    await indexes.settled()
    expect((await rowsIn(name)).find((row) => row.space === 'space-1')!.feeds).toEqual({ [`${OWNER}/${TOPIC}`]: '5', [`${OWNER}/${topicOf(2)}`]: '1' })
  })

  it('keeps no floor of a record whose row cannot be read once as many spaces as are held are unwritten', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    await indexes.of('opened').highest(OWNER, TOPIC)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 0; n < 256; n++) {
        const store = indexes.of(`space-${String(n)}`)
        await store.highest(OWNER, TOPIC)
        store.record(OWNER, TOPIC, 2n)
      }
      await indexes.settled()
      // Not held open, and no room to hold it: the record is lost, as a read of the space is unavailable.
      indexes.of('late').record(OWNER, TOPIC, 9n)
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    // The floors of the held spaces are written again by the next read of a space not held: the floor of `late` is not among them.
    expect(await indexes.of('another').highest(OWNER, TOPIC)).toBeUndefined()
    await indexes.settled()
    const spaces = await spacesIn(name)
    expect(spaces).toHaveLength(256)
    expect(spaces).not.toContain('late')
  })

  it('answers unavailable for a space not held open while the floors of as many spaces as are held are unwritten, writes them again at that read, and reads once they are written', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    // Opens the database first, so the failure below is the writes alone.
    await indexes.of('first').highest(OWNER, TOPIC)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 0; n < 256; n++) {
        const store = indexes.of(`space-${String(n)}`)
        await store.highest(OWNER, TOPIC)
        store.record(OWNER, TOPIC, 2n)
      }
      await indexes.settled()
      await expect(indexes.of('late').highest(OWNER, TOPIC)).rejects.toMatchObject({ name: 'ResolutionError', failure: 'unavailable' })
    } finally {
      writing.mockRestore()
    }
    expect(lines.filter((line) => line.includes('as many spaces as are held'))).toHaveLength(1)
    expect(lines.join('\n')).not.toMatch(/space-|late|[ab]{40}/)
    // The database takes writes again: the read that found them unwritten writes them, and then reads.
    expect(await indexes.of('late').highest(OWNER, TOPIC)).toBeUndefined()
    await indexes.settled()
    expect((await spacesIn(name)).length).toBe(256)
    expect(await partitionedFeedIndexes(pageStorage(), { name }).of('space-200').highest(OWNER, TOPIC)).toBe(2n)
  })

  it('holds and writes nothing for a space the browser retires while its row is read, so no row of it comes back when the floors left unwritten are written again', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-1').record(OWNER, TOPIC, 3n)
    await first.settled()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    // Opens the database first, so the one row read below is the step of the record.
    await indexes.of('opened').highest(OWNER, TOPIC)
    const original = IDBObjectStore.prototype.get
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      void indexes.forget(['space-1'])
      return original.call(this, key)
    })
    const store = indexes.of('space-1')
    try {
      store.record(OWNER, TOPIC, 5n)
      await indexes.settled()
    } finally {
      reading.mockRestore()
    }
    expect(await spacesIn(name)).toEqual([])
    expect(store.highest(OWNER, TOPIC)).toBeUndefined()
    // As many spaces as are held, less one, have floors no write holds: a space held for the retired one would be the last, and the next read would write them all again, its row among them.
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 0; n < 255; n++) {
        const other = indexes.of(`other-${String(n)}`)
        await other.highest(OWNER, TOPIC)
        other.record(OWNER, TOPIC, 2n)
      }
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    expect(await indexes.of('late').highest(OWNER, TOPIC)).toBeUndefined()
    await indexes.settled()
    expect(await spacesIn(name)).toEqual([])
  })

  it('writes nothing, and holds nothing, for a store made before the clearing when the clearing arrives while its row is read', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('space-1').record(OWNER, TOPIC, 3n)
    await first.settled()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    await indexes.of('opened').highest(OWNER, TOPIC)
    const original = IDBObjectStore.prototype.get
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(function (this: IDBObjectStore, key: IDBValidKey | IDBKeyRange) {
      void indexes.forgetAll()
      return original.call(this, key)
    })
    const store = indexes.of('space-1')
    try {
      store.record(OWNER, TOPIC, 5n)
      await indexes.settled()
    } finally {
      reading.mockRestore()
    }
    // The clearing came first: no row is written behind it, and a store of the new generation reads no floor.
    expect(await rowsIn(name)).toEqual([])
    expect(store.highest(OWNER, TOPIC)).toBeUndefined()
    expect(await indexes.of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('writes nothing again for a space the browser retires while the floors left unwritten are being written', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    await indexes.of('opened').highest(OWNER, TOPIC)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 0; n < 256; n++) {
        const store = indexes.of(`space-${String(n)}`)
        await store.highest(OWNER, TOPIC)
        store.record(OWNER, TOPIC, 2n)
      }
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    // The read that finds as many spaces unwritten as are held writes them again, and a space is retired while it does.
    const original = IDBObjectStore.prototype.put
    let retiring = true
    const putting = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (retiring) { retiring = false; void indexes.forget(['space-100']) }
      return original.call(this, value, key)
    })
    try {
      await indexes.of('late').highest(OWNER, TOPIC)
      await indexes.settled()
    } finally {
      putting.mockRestore()
    }
    const spaces = await spacesIn(name)
    expect(spaces).not.toContain('space-100')
    expect(spaces).toContain('space-101')
  })

  it('answers the floor its row holds for a feed that taking the row in let go of from the floors held, at the most feeds a space keeps', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    const second = partitionedFeedIndexes(pageStorage(), { name })
    const store = first.of('space-1')
    store.record(OWNER, topicOf(0), 5n)
    await first.settled()
    // 255 more feeds are followed, and their rows are not written: the 256 floors of the space are held in memory, the oldest the one the row holds.
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 1; n <= 255; n++) store.record(OWNER, topicOf(n), 1n)
      await first.settled()
    } finally {
      writing.mockRestore()
    }
    // The other page follows a 257th feed of the space: the row then holds it beside the first, and taking it in lets go of the oldest floor held, the first feed's.
    second.of('space-1').record(OWNER, topicOf(300), 1n)
    await second.settled()
    expect(await store.highest(OWNER, topicOf(0))).toBe(5n)
    expect(await store.highest(OWNER, topicOf(300))).toBe(1n)
    expect(await store.highest(OWNER, topicOf(255))).toBe(1n)
  })

  it('clears every row and every old key at once, and a store made before the clearing writes nothing after it', async () => {
    const name = freshName()
    const page = pageStorage()
    const indexes = partitionedFeedIndexes(page, { name })
    const before = indexes.of('space-1')
    before.record(OWNER, TOPIC, 3n)
    indexes.of('space-2').record(OWNER, TOPIC, 4n)
    await indexes.settled()
    // Old keys the database has not taken in yet are gone as soon as the clearing is asked for, so no later open takes them in.
    page.setItem('feed-indexes', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '1' }))
    page.setItem('feed-indexes/space-9', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '2' }))
    page.setItem('feed-indexes-spaces', JSON.stringify(['space-9']))
    page.setItem('unrelated', 'kept')
    const clearing = indexes.forgetAll()
    expect([...page.items.keys()]).toEqual(['unrelated'])
    expect(await clearing).toBe(true)
    expect(await rowsIn(name)).toEqual([])
    before.record(OWNER, TOPIC, 9n)
    expect(before.highest(OWNER, TOPIC)).toBeUndefined()
    await indexes.settled()
    expect(await rowsIn(name)).toEqual([])
    // A store made after the clearing belongs to a new generation and keeps what it records; the one before stays dead.
    const after = indexes.of('space-1')
    after.record(OWNER, TOPIC, 1n)
    await indexes.settled()
    expect(await spacesIn(name)).toEqual(['space-1'])
    expect(before.highest(OWNER, TOPIC)).toBeUndefined()
    expect(await after.highest(OWNER, TOPIC)).toBe(1n)
  })

  it('lets a write that was queued before the clearing go, so no row is written back behind it', async () => {
    const name = freshName()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    const store = indexes.of('space-1')
    expect(await store.highest(OWNER, TOPIC)).toBeUndefined()
    store.record(OWNER, TOPIC, 5n)
    store.record(OWNER, TOPIC, 6n)
    expect(await indexes.forgetAll()).toBe(true)
    await indexes.settled()
    expect(await rowsIn(name)).toEqual([])
    expect(await partitionedFeedIndexes(pageStorage(), { name }).of('space-1').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('resolves false from a forget or a clearing the database did not commit, and the next one that does commit resolves true', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    for (const space of ['space-1', 'space-2']) indexes.of(space).record(OWNER, TOPIC, 1n)
    await indexes.settled()
    const deleting = vi.spyOn(IDBObjectStore.prototype, 'delete').mockImplementationOnce(() => { throw new Error('the delete failed') })
    try {
      expect(await indexes.forget(['space-1'])).toBe(false)
    } finally {
      deleting.mockRestore()
    }
    expect(await spacesIn(name)).toEqual(['space-1', 'space-2'])
    // A delete that did not commit is said as one: no floor was raised since.
    expect(lines.filter((line) => line.includes('a delete of rows did not commit'))).toHaveLength(1)
    expect(lines.filter((line) => line.includes('floors raised since'))).toEqual([])
    expect(await indexes.forget(['space-1'])).toBe(true)
    expect(await spacesIn(name)).toEqual(['space-2'])
    const clearing = vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementationOnce(() => { throw new Error('the clear failed') })
    try {
      expect(await indexes.forgetAll()).toBe(false)
    } finally {
      clearing.mockRestore()
    }
    expect(await spacesIn(name)).toEqual(['space-2'])
    expect(await indexes.forgetAll()).toBe(true)
    expect(await rowsIn(name)).toEqual([])
    // Nothing to delete is a delete that committed.
    expect(await indexes.forget([])).toBe(true)
  })

  it('resolves false from a forget or a clearing when the database cannot be opened, and still removes the old keys', async () => {
    const page = pageStorage()
    page.setItem('feed-indexes/space-1', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem('feed-indexes/space-2', JSON.stringify({ [`${OWNER}/${TOPIC}`]: '4' }))
    page.setItem('feed-indexes-spaces', JSON.stringify(['space-1', 'space-2']))
    const refusing = { open: () => { throw new Error('no storage here') } } as unknown as IDBFactory
    const indexes = partitionedFeedIndexes(page, { factory: refusing })
    expect(await indexes.forget(['space-1'])).toBe(false)
    expect([...page.items.keys()].sort()).toEqual(['feed-indexes-spaces', 'feed-indexes/space-2'])
    expect(await indexes.forgetAll()).toBe(false)
    expect([...page.items.keys()]).toEqual([])
  })
})
