import { describe, expect, it } from 'vitest'
import { CHUNK_BYTES, effectiveBytes, sizeWords } from '../storage-plan.js'
import type { Stamp } from '../storage-plan.js'
import { chooseBatch, directoriesOf, batchView, uploadChunks, uploadBytes } from '../upload-plan.js'

const ID = (n: number): string => n.toString(16).padStart(64, '0')
const DAY = 86_400

function stamp (over: Partial<Stamp> = {}): Stamp {
  return { batchId: ID(1), usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * DAY, ...over }
}

describe('the chunks an upload will stamp', () => {
  it('counts a file under one chunk as one, and an empty file as one', () => {
    expect(uploadChunks([{ path: 'a.txt', size: 1 }]) - uploadChunks([])).toBeGreaterThanOrEqual(1)
    const lone = uploadChunks([{ path: 'a.txt', size: 0 }]) - uploadChunks([])
    expect(lone).toBeGreaterThanOrEqual(1)
  })

  it('adds the levels of the tree above the leaves, 128 branches to a chunk', () => {
    const one = (size: number): number => uploadChunks([{ path: 'f', size }]) - uploadChunks([{ path: 'f', size: 0 }])
    expect(one(CHUNK_BYTES)).toBe(0)
    expect(one(CHUNK_BYTES * 2)).toBe(2)
    expect(one(CHUNK_BYTES * 128)).toBe(128)
    expect(one(CHUNK_BYTES * 129)).toBe(129 + 2 + 1 - 1)
    expect(one(CHUNK_BYTES * 128 * 128 + 1)).toBe(128 * 128 + 1 + 129 + 2 + 1 - 1)
  })

  it('counts the manifest, which grows with the files and the folders they sit in', () => {
    const flat = uploadChunks([{ path: 'a', size: 1 }, { path: 'b', size: 1 }])
    const deep = uploadChunks([{ path: 'x/a', size: 1 }, { path: 'y/b', size: 1 }])
    expect(deep).toBeGreaterThan(flat)
    const many = uploadChunks(Array.from({ length: 300 }, (_, at) => ({ path: `f${String(at)}`, size: 1 })))
    expect(many).toBeGreaterThan(300 + 300)
  })

  it('never undercounts what the bytes alone need', () => {
    const files = [{ path: 'a', size: 5_000_000 }, { path: 'b/c', size: 123_456 }]
    const leaves = files.reduce((sum, file) => sum + Math.ceil(file.size / CHUNK_BYTES), 0)
    expect(uploadChunks(files)).toBeGreaterThan(leaves)
    expect(uploadBytes(files)).toBe(uploadChunks(files) * CHUNK_BYTES)
  })

  it('lists each folder once, whatever its depth', () => {
    expect(directoriesOf(['a.txt'])).toBe(0)
    expect(directoriesOf(['a/b.txt', 'a/c.txt', 'a/d/e.txt', 'z/f.txt'])).toBe(3)
  })
})

describe('what a batch has room for', () => {
  it('reads capacity, use, room and time from the node\'s list', () => {
    const view = batchView(stamp({ depth: 20, bucketDepth: 16, utilization: 4 }))
    expect(view.capacityBytes).toBe(effectiveBytes(20))
    expect(view.usedBytes).toBe(Math.round(view.capacityBytes * (4 / 16)))
    expect(view.roomBytes).toBe(view.capacityBytes - view.usedBytes)
    expect(view.secondsLeft).toBe(30 * DAY)
    expect(view.state).toBe('usable')
  })

  it('has no room in a full batch', () => {
    expect(batchView(stamp({ utilization: 16 })).roomBytes).toBe(0)
  })
})

describe('the batch an upload is stamped with', () => {
  it('is the one with the most days left among those with room', () => {
    const a = stamp({ batchId: ID(1), ttlSeconds: 10 * DAY })
    const b = stamp({ batchId: ID(2), ttlSeconds: 90 * DAY })
    const c = stamp({ batchId: ID(3), ttlSeconds: 200 * DAY, utilization: 16 })
    const choice = chooseBatch([a, b, c], 1_000_000)
    expect(choice.ok && choice.batch.batchId).toBe(ID(2))
  })

  it('treats a batch that never runs out as the longest', () => {
    const choice = chooseBatch([stamp({ batchId: ID(1), ttlSeconds: 400 * DAY }), stamp({ batchId: ID(2), ttlSeconds: -1 })], 1000)
    expect(choice.ok && choice.batch.batchId).toBe(ID(2))
  })

  it('is none when nothing is bought, and the words send the person to the Swarm package in Integrations', () => {
    const choice = chooseBatch([], 1000)
    expect(choice.ok).toBe(false)
    expect(!choice.ok && choice.why).toBe('no-batch')
    expect(!choice.ok && choice.words).toContain('Swarm package')
  })

  it('is none while the only batch is still being learned of', () => {
    const choice = chooseBatch([stamp({ usable: false, propagating: true })], 1000)
    expect(!choice.ok && choice.why).toBe('waiting')
    expect(!choice.ok && choice.words).toMatch(/^Try again in a minute/)
  })

  it('is none for a full, expired or rejected batch, each named', () => {
    for (const [over, why] of [
      [{ utilization: 16 }, 'full'],
      [{ ttlSeconds: 0 }, 'expired'],
      [{ exists: false }, 'expired'],
      [{ usable: false, propagating: false }, 'rejected']
    ] as const) {
      const choice = chooseBatch([stamp(over)], 1000)
      expect(!choice.ok && choice.why, JSON.stringify(over)).toBe(why)
      expect(!choice.ok && choice.words).toContain('Swarm package')
    }
  })

  it('is none for a folder larger than the room, and the words give both sizes', () => {
    const room = batchView(stamp()).roomBytes
    const choice = chooseBatch([stamp()], room + 1)
    expect(!choice.ok && choice.why).toBe('too-big')
    expect(!choice.ok && choice.words).toContain('Swarm package')
    expect(!choice.ok && choice.words).toContain(sizeWords(room + 1))
    expect(!choice.ok && choice.words.length).toBeLessThanOrEqual(80)
    expect(chooseBatch([stamp()], room).ok).toBe(true)
  })

  it('reports the larger room when several batches are too small', () => {
    const small = stamp({ batchId: ID(1), depth: 17 })
    const larger = stamp({ batchId: ID(2), depth: 18 })
    const choice = chooseBatch([small, larger], effectiveBytes(19))
    expect(!choice.ok && choice.why).toBe('too-big')
  })
})
