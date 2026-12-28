import { describe, expect, it } from 'vitest'
import {
  BATCH_STATES, MAX_LISTED_DEPTH, MIN_DEPTH, batchStateOf, daysLeftWords, effectiveBytes, fillOf, parseStamps, sizeWords, stateWords
} from '../storage-plan.js'
import type { Stamp } from '../storage-plan.js'

const BATCH = 'ab'.repeat(32)
const stamp = (over: Partial<Stamp> = {}): Stamp => ({ batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 0, ttlSeconds: 30 * 86_400, ...over })

describe('what a batch holds', () => {
  /** An independent count: the chance that no bucket of 65,536 passes `capacity`, from log-factorials, for `chunks` chunks. */
  function reaches (chunks: number, capacity: number): number {
    const lambda = chunks / 65_536
    let logFactorial = 0
    let within = 0
    for (let k = 0; k <= capacity; k += 1) {
      if (k > 0) logFactorial += Math.log(k)
      within += Math.exp(-lambda + k * Math.log(lambda) - logFactorial)
    }
    return within ** 65_536
  }

  it('is the size an upload reaches before one bucket is full, at a 95% chance', () => {
    for (const depth of [17, 18, 20, 22]) {
      const capacity = 2 ** (depth - 16)
      const chunks = effectiveBytes(depth) / 4096
      expect(reaches(chunks, capacity), `depth ${String(depth)} at ${String(chunks)} chunks`).toBeGreaterThan(0.949)
      expect(reaches(chunks * 1.01, capacity), `depth ${String(depth)} past it`).toBeLessThan(0.95)
    }
  })

  it('holds a larger share of the batch\'s whole size at each depth, up to the deepest listed', () => {
    let share = 0
    for (let depth = MIN_DEPTH; depth <= MAX_LISTED_DEPTH; depth += 1) {
      const next = effectiveBytes(depth) / (2 ** depth * 4096)
      expect(next, `depth ${String(depth)}`).toBeGreaterThan(share)
      expect(next).toBeLessThan(1)
      share = next
    }
    const chunks = effectiveBytes(30) / 4096
    expect(reaches(chunks, 2 ** 14)).toBeGreaterThan(0.949)
    expect(reaches(chunks * 1.01, 2 ** 14)).toBeLessThan(0.95)
  }, 30_000)

  it('grows with the depth and never reaches the batch\'s whole size', () => {
    let last = 0
    for (let depth = MIN_DEPTH; depth <= 24; depth += 1) {
      expect(effectiveBytes(depth)).toBeGreaterThan(last)
      expect(effectiveBytes(depth)).toBeLessThan(2 ** depth * 4096)
      last = effectiveBytes(depth)
    }
  })
})

describe('words for sizes and times', () => {
  it('writes a size in the unit a person reads', () => {
    expect(sizeWords(500)).toBe('500 bytes')
    expect(sizeWords(4 * 1024)).toBe('4 KB')
    expect(sizeWords(Math.round(4.3 * 2 ** 20))).toBe('4.3 MB')
    expect(sizeWords(996 * 2 ** 20)).toBe('996 MB')
    expect(sizeWords(8.3 * 2 ** 30)).toBe('8.3 GB')
  })

  it('says how long a batch lasts', () => {
    expect(daysLeftWords(30 * 86_400 + 5)).toBe('30 days left')
    expect(daysLeftWords(86_400)).toBe('1 day left')
    expect(daysLeftWords(3600)).toBe('less than a day left')
    expect(daysLeftWords(0)).toBe('none left')
    expect(daysLeftWords(-1)).toBe('no end in sight')
  })
})

describe('a batch in the node\'s list', () => {
  const entry = { batchID: BATCH, utilization: 3, usable: true, propagating: false, label: '', depth: 20, amount: '100', bucketDepth: 16, blockNumber: 5, immutableFlag: true, exists: true, batchTTL: 2_592_000 }

  it('reads the fields it needs and drops an entry that lacks one', () => {
    expect(parseStamps({ stamps: [entry, { ...entry, batchID: 'xyz' }, { ...entry, depth: 'deep' }, { ...entry, depth: 16 }, { ...entry, depth: 33 }, null, 7, { ...entry, usable: 'yes' }, { ...entry, batchTTL: 1.5 }] })).toEqual([
      { batchId: BATCH, usable: true, propagating: false, exists: true, depth: 20, bucketDepth: 16, utilization: 3, ttlSeconds: 2_592_000 }
    ])
    expect(parseStamps(null)).toEqual([])
    expect(parseStamps({ stamps: 'no' })).toEqual([])
  })

  it('is waiting while the network learns of it, usable after, and rejected when waiting will not help', () => {
    expect(batchStateOf(stamp({ usable: false, propagating: true }))).toBe('waiting')
    expect(batchStateOf(stamp())).toBe('usable')
    expect(batchStateOf(stamp({ usable: false, propagating: false }))).toBe('rejected')
  })

  it('is nearly full from four fifths of the fullest bucket, and full when it is', () => {
    expect(fillOf(stamp({ depth: 20, utilization: 8 }))).toBe(0.5)
    expect(batchStateOf(stamp({ utilization: 12 }))).toBe('usable')
    expect(batchStateOf(stamp({ utilization: 13 }))).toBe('nearly-full')
    expect(batchStateOf(stamp({ utilization: 16 }))).toBe('full')
    expect(batchStateOf(stamp({ utilization: 99 }))).toBe('full')
  })

  it('is nearly expired inside three days, expired at none, and gone when the chain does not hold it', () => {
    expect(batchStateOf(stamp({ ttlSeconds: 3 * 86_400 }))).toBe('usable')
    expect(batchStateOf(stamp({ ttlSeconds: 3 * 86_400 - 1 }))).toBe('nearly-expired')
    expect(batchStateOf(stamp({ ttlSeconds: 0 }))).toBe('expired')
    expect(batchStateOf(stamp({ exists: false, ttlSeconds: -1 }))).toBe('expired')
    expect(batchStateOf(stamp({ ttlSeconds: -1 }))).toBe('usable')
  })

  it('names the more pressing state when two apply, and has a sentence for every state', () => {
    expect(batchStateOf(stamp({ utilization: 16, ttlSeconds: 100 }))).toBe('full')
    expect(batchStateOf(stamp({ usable: false, propagating: true, ttlSeconds: 0 }))).toBe('expired')
    for (const state of BATCH_STATES) expect(stateWords(state).length).toBeGreaterThan(10)
  })
})
