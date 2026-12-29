import { describe, expect, it } from 'vitest'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import { searchNewest } from '../feed-search.js'
import type { FeedSearch } from '../feed-search.js'

/** A feed of updates 0..head held in memory, each answered at once or after `delay` turns of the timer queue. */
function feed (head: number, options: { floor?: number, gone?: readonly number[], delay?: (index: number) => number, guess?: bigint | undefined, maxProbes?: number } = {}) {
  const asked: number[] = []
  const found: bigint[] = []
  const search: FeedSearch<string> = {
    floor: options.floor === undefined ? undefined : BigInt(options.floor),
    probe: async (index) => {
      asked.push(Number(index))
      if (options.delay !== undefined) await new Promise((resolve) => setTimeout(resolve, options.delay!(Number(index))))
      return index <= BigInt(head) && options.gone?.includes(Number(index)) !== true ? `update ${String(index)}` : undefined
    },
    guess: Promise.resolve(options.guess),
    maxProbes: options.maxProbes ?? 64,
    onFound: (index) => { found.push(index) }
  }
  return { search, asked, found, run: async () => await searchNewest(search, new AbortController().signal) }
}

const heads = Array.from({ length: 301 }, (_, head) => head)

describe('searchNewest', () => {
  it('finds every head from 0 to 300', async () => {
    for (const head of heads) expect((await feed(head).run()).index, `head ${String(head)}`).toBe(BigInt(head))
  })

  it('finds every head from a floor of 0, 5, the head and one below it', async () => {
    for (const head of heads) {
      for (const floor of [0, 5, head, head - 1]) {
        if (floor < 0 || floor > head) continue
        const { run, asked } = feed(head, { floor })
        expect((await run()).index, `head ${String(head)} floor ${String(floor)}`).toBe(BigInt(head))
        expect(Math.min(...asked)).toBe(floor)
      }
    }
  })

  it('finds the head whatever order the answers come in', async () => {
    let seed = 1
    const random = (): number => { seed = (seed * 48271) % 2147483647; return seed % 4 }
    for (let head = 0; head <= 300; head += 7) expect((await feed(head, { delay: random }).run()).index, `head ${String(head)}`).toBe(BigInt(head))
  })

  it('goes on above an index with no update once a higher one is found', async () => {
    // 20 is gone, and its answer is in before the higher ones.
    const { run } = feed(112, { gone: [20], delay: (index) => index === 20 ? 0 : 2 })
    expect((await run()).index).toBe(112n)
  })

  it('costs two probes when nothing is past the floor', async () => {
    for (const floor of [0, 9, 112]) {
      const { run, asked } = feed(floor, { floor })
      await run()
      expect(asked.sort((a, b) => a - b)).toEqual([floor, floor + 1])
    }
  })

  it('tells of each higher update as it is found, the newest last', async () => {
    const { run, found } = feed(112)
    await run()
    expect(found).toEqual([...found].sort((a, b) => Number(a - b)))
    expect(found.at(-1)).toBe(112n)
  })

  it('stays within its probes for a long feed, and says so past them', async () => {
    for (const head of [1, 10, 112, 1000, 100_000, 1_000_000_000]) {
      const { run, asked } = feed(head)
      expect((await run()).index).toBe(BigInt(head))
      expect(asked.length, `head ${String(head)}`).toBeLessThanOrEqual(64)
    }
    const { run, asked } = feed(100_000, { maxProbes: 12 })
    await expect(run()).rejects.toMatchObject({ failure: 'unverifiable', message: expect.stringMatching(/12 probes/) })
    expect(asked.length).toBe(12)
  })

  it('ends at once on a failure that is not a missing answer', async () => {
    const { search } = feed(5)
    const refused = new ResolutionError('unverifiable', 'forged')
    await expect(searchNewest({ ...search, probe: async () => { throw refused } }, new AbortController().signal)).rejects.toBe(refused)
  })

  it('stops when the caller does, whether or not its probes hear of it', async () => {
    const { search } = feed(5)
    const caller = new AbortController()
    const running = searchNewest({ ...search, probe: async () => await new Promise<string>(() => {}) }, caller.signal)
    caller.abort()
    await expect(running).rejects.toMatchObject({ failure: 'unavailable' })
  })
})
