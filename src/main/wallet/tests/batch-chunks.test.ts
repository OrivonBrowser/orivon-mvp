import { describe, expect, it } from 'vitest'
import { USE_LIMITS } from '../../../contracts/index.js'
import { MAX_BATCH_REQUESTS } from '../../../wallet/account.js'
import { chunksOf, REQUEST_OVERHEAD_BYTES } from '../batch-chunks.js'

const of = (...sizes: number[]): Array<{ payload: Uint8Array }> => sizes.map((size) => ({ payload: new Uint8Array(size) }))
const small = (count: number): Array<{ payload: Uint8Array }> => of(...Array.from({ length: count }, () => 100))

describe('the calls a series is split into', () => {
  it('is none for no requests, and one call for as many as a call may carry', () => {
    expect(chunksOf([])).toEqual([])
    expect(chunksOf(small(1))).toEqual([[0, 1]])
    expect(chunksOf(small(MAX_BATCH_REQUESTS))).toEqual([[0, MAX_BATCH_REQUESTS]])
  })

  it('starts another call after the eighth request, in order and with none left out', () => {
    expect(chunksOf(small(MAX_BATCH_REQUESTS + 1))).toEqual([[0, 8], [8, 9]])
    expect(chunksOf(small(20))).toEqual([[0, 8], [8, 16], [16, 20]])
  })

  it('starts another call when the next request would take the payloads of a call past the bytes one call may carry', () => {
    const half = Math.floor(USE_LIMITS.callPayloadBytes / 2) - REQUEST_OVERHEAD_BYTES
    expect(chunksOf(of(half, half))).toEqual([[0, 2]])
    expect(chunksOf(of(half, half, 1))).toEqual([[0, 2], [2, 3]])
    expect(chunksOf(of(half, half + 1))).toEqual([[0, 1], [1, 2]])
    // With the overhead counted, the fourth of the largest payloads a request may have would take the call to 1,070,056 bytes, so it starts the next call.
    expect(chunksOf(of(1000, 262_144, 262_144, 262_144, 262_144, 1000))).toEqual([[0, 4], [4, 6]])
  })

  it('counts what each request carries beside its payload, so that eight empty payloads still fill a call only to the eighth', () => {
    expect(chunksOf(of(0, 0, 0, 0, 0, 0, 0, 0, 0))).toEqual([[0, 8], [8, 9]])
    expect(REQUEST_OVERHEAD_BYTES * MAX_BATCH_REQUESTS).toBeLessThan(USE_LIMITS.callPayloadBytes)
  })

  it('gives a request that alone is more than a call may carry a call of its own', () => {
    const huge = USE_LIMITS.callPayloadBytes * 2
    expect(chunksOf(of(10, huge, 10))).toEqual([[0, 1], [1, 2], [2, 3]])
    expect(chunksOf(of(huge))).toEqual([[0, 1]])
  })

  it('never makes a call of more than eight requests or more bytes than a call carries, whatever the sizes', () => {
    const sizes = Array.from({ length: 200 }, (_unused, at) => (at * 7919) % 300_000)
    const requests = of(...sizes)
    const chunks = chunksOf(requests)
    expect(chunks.flatMap(([from, to]) => Array.from({ length: to - from }, (_unused, at) => from + at))).toEqual(sizes.map((_size, at) => at))
    for (const [from, to] of chunks) {
      expect(to - from).toBeLessThanOrEqual(MAX_BATCH_REQUESTS)
      const bytes = sizes.slice(from, to).reduce((sum, size) => sum + size + REQUEST_OVERHEAD_BYTES, 0)
      if (to - from > 1) expect(bytes).toBeLessThanOrEqual(USE_LIMITS.callPayloadBytes)
    }
  })
})
