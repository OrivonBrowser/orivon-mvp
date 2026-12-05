// The floors a page holds in memory: one no write committed (or whose row could not be read) is let go of last when a row is taken in, a space read across a clearing is never held open, and a floor let go of past the bound is said once.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import { partitionedFeedIndexes } from '../feed-indexes.js'
import { OWNER, TOPIC, freshName, rowsIn, topicOf } from './feed-floors.test-helpers.js'
import { pageStorage } from './page-storage.test-helpers.js'

describe('the floors a page holds only in memory', () => {
  it('answers a floor whose row read and write both failed after a row of as many other feeds as a space keeps is read', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    for (let n = 1; n <= 256; n++) first.of('space-1').record(OWNER, topicOf(n), 1n)
    await first.settled()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    // Opens the database first, so the failures below are the row of the record and its write alone.
    await indexes.of('opened').highest(OWNER, TOPIC)
    const reading = vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementationOnce(() => { throw new Error('the row cannot be read') })
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      indexes.of('space-1').record(OWNER, topicOf(0), 5n)
      await indexes.settled()
    } finally {
      reading.mockRestore()
      writing.mockRestore()
    }
    // The row of the space holds 256 other feeds: taking it in is not allowed to let go of the one floor only this page holds.
    expect(await indexes.of('space-1').highest(OWNER, topicOf(1))).toBe(1n)
    expect(await indexes.of('space-1').highest(OWNER, topicOf(0))).toBe(5n)
    // The next floor raised for the space writes the one held beside it.
    indexes.of('space-1').record(OWNER, topicOf(300), 1n)
    await indexes.settled()
    expect((await rowsIn(name))[0]!.feeds[`${OWNER}/${topicOf(0)}`]).toBe('5')
  })

  it('holds no space open for a read that began before a clearing of every space, when the clearing arrives while the floors left unwritten are written', async () => {
    const name = freshName()
    const first = partitionedFeedIndexes(pageStorage(), { name })
    first.of('kept').record(OWNER, TOPIC, 4n)
    await first.settled()
    const indexes = partitionedFeedIndexes(pageStorage(), { name })
    // Opens the database first, so the failure below is the writes alone.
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
    // The read of a space not held finds as many spaces unwritten as are held and writes them again, and every space is cleared while it does: the row it then reads is the one the clearing is about to delete.
    const original = IDBObjectStore.prototype.put
    let clearing = true
    const putting = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      if (clearing) { clearing = false; void indexes.forgetAll() }
      return original.call(this, value, key)
    })
    try {
      expect(await indexes.of('kept').highest(OWNER, TOPIC)).toBeUndefined()
      await indexes.settled()
    } finally {
      putting.mockRestore()
    }
    expect(await rowsIn(name)).toEqual([])
    // A store of the new generation answers no floor of the space: the row read before the clearing was not held open.
    expect(await indexes.of('kept').highest(OWNER, TOPIC)).toBeUndefined()
  })

  it('says once, in counts alone, that it let go of a floor it could not keep, because as many spaces as are held already hold floors no write committed', async () => {
    const name = freshName()
    const lines: string[] = []
    const indexes = partitionedFeedIndexes(pageStorage(), { name, log: (line) => { lines.push(line) } })
    // Opens the database first, so the failure below is the writes and the rows alone.
    await indexes.of('opened').highest(OWNER, TOPIC)
    const writing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('the quota is full') })
    try {
      for (let n = 0; n < 256; n++) {
        const store = indexes.of(`space-${String(n)}`)
        await store.highest(OWNER, TOPIC)
        store.record(OWNER, TOPIC, 2n)
      }
      await indexes.settled()
      expect(lines.filter((line) => line.includes('was let go of'))).toEqual([])
      // Two spaces not held open, and no room to hold either: both floors are lost, and the line says so once.
      indexes.of('late-one').record(OWNER, TOPIC, 9n)
      indexes.of('late-two').record(OWNER, TOPIC, 9n)
      await indexes.settled()
    } finally {
      writing.mockRestore()
    }
    const said = lines.filter((line) => line.includes('was let go of'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatch(/256 spaces/)
    expect(lines.join('\n')).not.toMatch(/space-|late-|[ab]{40}/)
  })
})
