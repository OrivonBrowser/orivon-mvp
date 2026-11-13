import { describe, expect, it } from 'vitest'
import { encode } from '../abi.js'
import { ByteBudget } from '../budget.js'
import { createWeb3Client } from '../client.js'
import { LIMITS, MIB } from '../limits.js'
import { fakeChain, fakeNames } from './chain.test-helpers.js'
import { failure, MAIN, OTHER, autoContract, manualContract, resourceContract, text } from './synthetic.test-helpers.js'

const PAGE = MIB - 200

const heldBy = (mount: { readonly answers: unknown }): number => (mount.answers as { bytes: number }).bytes

/** A contract in manual mode with a page of nearly 1 MiB at each of `paths`. */
function pages (paths: number) {
  const big = new Uint8Array(PAGE).fill(0x41)
  return manualContract(Object.fromEntries(Array.from({ length: paths }, (_, index) => [`/p${index}`, big])))
}

describe('what the mounts of one client keep', () => {
  it('stays within one budget however many mounts read, and a mount that lost its bytes reads again', async () => {
    const chain = fakeChain({ contracts: { [MAIN]: pages(1) }, block: 9 })
    const budget = new ByteBudget(3 * MIB)
    const client = createWeb3Client({ chain, names: fakeNames({}), budget })
    const mounts = []
    for (let index = 0; index < 20; index++) {
      const mounted = await client.mount(MAIN)
      if (mounted.mount === null) throw new Error('no mount')
      await client.read(mounted.mount, '/p0', '', 0, 10)
      mounts.push(mounted.mount)
      expect(budget.held).toBeLessThanOrEqual(3 * MIB)
    }
    const first = mounts[0]
    if (first === undefined) throw new Error('no first mount')
    expect(heldBy(first)).toBe(0)
    const before = chain.calls().length
    const again = await client.read(first, '/p0', '', 0, 10)
    expect(again.bytes).toHaveLength(10)
    expect(chain.calls().length).toBe(before + 1)
  })

  it('counts every mount of a client against 64 MiB unless it is given a budget', async () => {
    expect(LIMITS.keptBytes).toBe(64 * MIB)
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: pages(1) }, block: 9 }), names: fakeNames({}) })
    let held = 0
    const mounts = []
    for (let index = 0; index < 80; index++) {
      const mounted = await client.mount(MAIN)
      if (mounted.mount === null) throw new Error('no mount')
      await client.read(mounted.mount, '/p0', '', 0, 10)
      mounts.push(mounted.mount)
    }
    for (const mount of mounts) held += heldBy(mount)
    expect(held).toBeLessThanOrEqual(LIMITS.keptBytes)
    expect(held).toBeGreaterThan(LIMITS.keptBytes - 2 * MIB)
  })

  it('keeps one mount within its own 8 MiB as well', async () => {
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: pages(12) }, block: 9 }), names: fakeNames({}) })
    const mounted = await client.mount(MAIN)
    if (mounted.mount === null) throw new Error('no mount')
    for (let index = 0; index < 12; index++) await client.read(mounted.mount, `/p${index}`, '', 0, 10)
    expect(heldBy(mounted.mount)).toBeGreaterThan(7 * MIB)
    expect(heldBy(mounted.mount)).toBeLessThanOrEqual(LIMITS.cacheBytes)
  })

  it('counts the mode it read of a contract a chunk names beside the answers', async () => {
    const first = resourceContract(() => ({ body: 'one', headers: { 'web3-next-chunk': `web3://${OTHER}/x` } }))
    const budget = new ByteBudget(8 * MIB)
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: first, [OTHER]: resourceContract(() => ({ body: 'two' })) }, block: 9 }), names: fakeNames({}), budget })
    const mounted = await client.mount(MAIN)
    if (mounted.mount === null) throw new Error('no mount')
    expect(text((await client.read(mounted.mount, '/', '', 0, 100)).bytes)).toBe('onetwo')
    const mode = OTHER.length * 2 + LIMITS.entryBytes
    expect((mounted.mount.modes as unknown as { bytes: number }).bytes).toBe(mode)
    expect(heldBy(mounted.mount)).toBeGreaterThan(6 + '1|/|'.length * 2 + LIMITS.entryBytes)
    expect(budget.held).toBe(heldBy(mounted.mount) + mode)
  })

  it('lets go of a mount\'s bytes when it is closed', async () => {
    const budget = new ByteBudget(8 * MIB)
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: pages(2) }, block: 9 }), names: fakeNames({}), budget })
    const mounted = await client.mount(MAIN)
    if (mounted.mount === null) throw new Error('no mount')
    await client.read(mounted.mount, '/p0', '', 0, 10)
    await client.read(mounted.mount, '/p1', '', 0, 10)
    expect(budget.held).toBeGreaterThan(2 * PAGE)
    mounted.mount.close()
    expect(budget.held).toBe(0)
  })
})

describe('the JSON of a returns= attribute', () => {
  const returning = (value: unknown, type: string) => autoContract({ f: { types: [], answer: () => encode([type], [value]) } })

  it('is refused as too large when escaping makes a 1 MiB return several times larger', async () => {
    const controls = new TextDecoder().decode(new Uint8Array(MIB - 256).fill(0x01))
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: returning(controls, 'string') }, block: 9 }), names: fakeNames({}) })
    const mounted = await client.mount(MAIN)
    if (mounted.mount === null) throw new Error('no mount')
    const error = await failure(client.read(mounted.mount, '/f', 'returns=(string)', 0, 16))
    expect(error.code).toBe('too-large')
    expect(error.facts).toMatchObject({ what: 'json', limit: LIMITS.jsonBytes })
  })

  it('serves a return of the widest integers, which is written in a little over twice its size', async () => {
    const values = Array.from({ length: 32_000 }, (_, index) => (1n << 255n) + BigInt(index))
    const client = createWeb3Client({ chain: fakeChain({ contracts: { [MAIN]: returning(values, 'uint256[]') }, block: 9 }), names: fakeNames({}) })
    const mounted = await client.mount(MAIN)
    if (mounted.mount === null) throw new Error('no mount')
    const read = await client.read(mounted.mount, '/f', 'returns=(uint256[])', 0, 64)
    expect(read.size).toBeGreaterThan(2 * MIB)
    expect(read.size).toBeLessThanOrEqual(LIMITS.jsonBytes)
    expect(text(read.bytes).startsWith('[["0x8000')).toBe(true)
  })
})
