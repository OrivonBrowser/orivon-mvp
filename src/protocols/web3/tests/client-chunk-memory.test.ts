import { describe, expect, it } from 'vitest'
import { ByteBudget } from '../budget.js'
import { createWeb3Client } from '../client.js'
import { LIMITS, MIB } from '../limits.js'
import type { Web3Mount } from '../mount.js'
import { fakeChain, fakeNames } from './chain.test-helpers.js'
import { open } from './client.test-helpers.js'
import { failure, MAIN, manualContract, OTHER, resourceContract, text } from './synthetic.test-helpers.js'

const NEXT = 'web3-next-chunk'
const CHUNKS = 40
const SIZE = 10_000

const heldBy = (mount: Web3Mount): number => (mount.answers as unknown as { bytes: number }).bytes

/** A body of `count` chunks of `SIZE` bytes, the chunk at `/c<n>` made of the digit n. */
const chunks = (count: number, bodyOf: (index: number) => string = (index) => String(index % 10).repeat(SIZE)) => resourceContract((resource) => {
  const index = resource.length === 0 ? 1 : Number(resource[0]?.slice(1))
  return { body: bodyOf(index), headers: index < count ? { [NEXT]: `/c${index + 1}` } : {} }
})

/** What the pages of other mounts read: one of nearly 1 MiB at `/big`. */
const BIG = manualContract({ '/big': new Uint8Array(MIB - 200).fill(2) })

/** A client over a body in chunks at `MAIN` and a big page at `OTHER`, with the whole body read once through one mount. */
async function walked (budget: ByteBudget, bodyOf?: (index: number) => string) {
  const chain = fakeChain({ contracts: { [MAIN]: chunks(CHUNKS, bodyOf), [OTHER]: BIG }, block: 7 })
  const client = createWeb3Client({ chain, names: fakeNames({}), budget })
  const mount = await open(client, MAIN)
  await client.read(mount, '/', '', 0, SIZE * CHUNKS)
  return {
    chain,
    client,
    mount,
    /** Pages of other mounts read through the same client, so the memory they share is spent on them. */
    crowd: async (pages: number): Promise<void> => {
      for (let index = 0; index < pages; index++) await client.read(await open(client, OTHER), '/big', '', 0, 10)
    }
  }
}

describe('what a client keeps of a body in chunks when the pages of other mounts need the memory', () => {
  it('is read again with one chain call, not one for each chunk, by the slice that follows', async () => {
    const { chain, client, mount, crowd } = await walked(new ByteBudget(LIMITS.keptBytes))
    await crowd(70)
    const before = chain.calls().length
    const next = await client.read(mount, '/', '', SIZE * (CHUNKS - 2) + 50, 50)
    expect(text(next.bytes)).toBe('9'.repeat(50))
    expect(chain.calls().length - before).toBe(1)
  })

  it('gives the bytes it held up and keeps a place for every chunk it walked, counted against the budget', async () => {
    const { mount, crowd } = await walked(new ByteBudget(LIMITS.keptBytes))
    const whole = heldBy(mount)
    expect(whole).toBeGreaterThan(SIZE * CHUNKS)
    await crowd(70)
    expect(heldBy(mount)).toBeLessThan(whole - SIZE * (CHUNKS - 2))
    expect(heldBy(mount)).toBeGreaterThanOrEqual(CHUNKS * LIMITS.positionBytes)
  })

  it('counts the bytes again when a slice reads chunks back, and the places once, however often it is read', async () => {
    const budget = new ByteBudget(LIMITS.keptBytes)
    const { client, mount, crowd } = await walked(budget)
    await crowd(70)
    const kept = heldBy(mount)
    await client.read(mount, '/', '', SIZE * 10, 50)
    expect(heldBy(mount)).toBe(kept + SIZE)
    await client.read(mount, '/', '', SIZE * 10, 50)
    expect(heldBy(mount)).toBe(kept + SIZE)
  })

  it('gives the first chunk up as well, and reads it again as it was when a slice asks for it', async () => {
    const { chain, client, mount, crowd } = await walked(new ByteBudget(LIMITS.keptBytes))
    await crowd(70)
    const before = chain.calls().length
    const start = await client.read(mount, '/', '', SIZE - 50, 100)
    expect(text(start.bytes)).toBe('1'.repeat(50) + '2'.repeat(50))
    expect(chain.calls().length - before).toBe(2)
  })

  it('is refused when the node answers the first chunk another way the second time', async () => {
    let changed = false
    const budget = new ByteBudget(LIMITS.keptBytes)
    const { client, mount, crowd } = await walked(budget, (index) => (index === 1 && changed ? 'x' : String(index % 10)).repeat(SIZE))
    await crowd(70)
    changed = true
    const error = await failure(client.read(mount, '/', '', 0, 10))
    expect(error.facts).toMatchObject({ reason: 'chunk-changed' })
  })

  it('is dropped whole, places included, when the places alone do not fit the budget', async () => {
    const { chain, client, mount, crowd } = await walked(new ByteBudget(8 * 1024))
    await crowd(2)
    const before = chain.calls().length
    await client.read(mount, '/', '', SIZE * (CHUNKS - 2), 50)
    expect(chain.calls().length - before).toBeGreaterThan(CHUNKS - 2)
  })
})
