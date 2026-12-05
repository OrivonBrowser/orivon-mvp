// The floors a page holds only in memory (their write did not commit, or their row could not be read): taking a row in never lets go of one before a floor the row holds, and what is let go of is said once.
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
})
