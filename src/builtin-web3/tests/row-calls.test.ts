import { describe, expect, it } from 'vitest'
import type { CodeHandle, OrivonUse } from '../../contracts/index.js'
import { encode } from '../../protocols/web3/abi.js'
import { ByteBudget } from '../../protocols/web3/budget.js'
import { LIMITS, MIB } from '../../protocols/web3/limits.js'
import { MAIN, bytesAnswer, manualContract, resourceContract, text } from '../../protocols/web3/tests/synthetic.test-helpers.js'
import { UNIVERSAL_RESOLVER } from '../names.js'
import { MAX_MOUNTS, createWeb3Row } from '../row.js'
import { contextOver, fakeEthereum } from './fake-ethereum.js'

interface MountOk { mountId: string }
interface MountFailed { problem: string, detail: string }
interface Read { status: number, size: number | null, bytes: Uint8Array, end: boolean }

const calls = (ethereum: { readonly seen: readonly { readonly fn: string }[] }): number => ethereum.seen.filter((seen) => seen.fn === 'call').length

describe('the reads of a body in chunks, across two calls', () => {
  const contract = () => resourceContract((resource) => {
    if (resource.length === 0) return { body: 'A'.repeat(100), headers: { 'web3-next-chunk': '/c2' } }
    if (resource[0] === 'c2') return { body: 'B'.repeat(100), headers: { 'web3-next-chunk': '/c3' } }
    return { body: 'C'.repeat(100) }
  })

  it('go through the call that asked for each slice, so the first call\'s use sees nothing of the second', async () => {
    const ethA = fakeEthereum({ contracts: { [MAIN]: contract() }, block: 7 })
    const ethB = fakeEthereum({ contracts: { [MAIN]: contract() }, block: 7 })
    const row = createWeb3Row({ newMountId: () => 'm1' })
    const callA = contextOver(ethA)
    const callB = contextOver(ethB)
    const { mountId } = await row.mount(callA, 'web3', MAIN, 'p') as MountOk
    await row.read(callA, mountId, '/', '', 0, 50)
    const aAfterFirst = ethA.seen.length
    const second = await row.read(callB, mountId, '/', '', 150, 100) as Read
    expect(text(second.bytes)).toBe('B'.repeat(50) + 'C'.repeat(50))
    expect(ethA.seen.length).toBe(aAfterFirst)
    expect(calls(ethB)).toBe(2)
  })

  it('end when the call that asked for them is cancelled', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: contract() }, block: 7 })
    const row = createWeb3Row({ newMountId: () => 'm1' })
    const { mountId } = await row.mount(contextOver(ethereum), 'web3', MAIN, 'p') as MountOk
    await row.read(contextOver(ethereum), mountId, '/', '', 0, 50)
    const before = calls(ethereum)
    const gone = new AbortController()
    gone.abort()
    await expect(row.read(contextOver(ethereum, gone.signal), mountId, '/', '', 150, 100)).rejects.toMatchObject({ code: 'aborted' })
    expect(calls(ethereum)).toBe(before)
  })
})

describe('what the mounts of the row keep', () => {
  const pageOf = (length: number) => manualContract({ '/x': new Uint8Array(length).fill(1) })

  it('stays within the budget however many mounts read, up to the number of mounts it keeps', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: pageOf(64 * 1024) }, block: 5 })
    const budget = new ByteBudget(LIMITS.keptBytes)
    let next = 0
    const row = createWeb3Row({ newMountId: () => `m${++next}`, budget })
    const context = contextOver(ethereum)
    for (let index = 0; index < MAX_MOUNTS + 52; index++) {
      const { mountId } = await row.mount(context, 'web3', MAIN, 'p') as MountOk
      await row.read(context, mountId, '/x', '', 0, 10)
    }
    expect(budget.held).toBeLessThanOrEqual(LIMITS.keptBytes)
    expect(budget.held).toBeGreaterThan(LIMITS.keptBytes - 128 * 1024)
  }, 60_000)

  it('answers again from a mount whose bytes were dropped, asking Ethereum once more', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: pageOf(MIB - 200) }, block: 5 })
    const budget = new ByteBudget(3 * MIB)
    let next = 0
    const row = createWeb3Row({ newMountId: () => `m${++next}`, budget })
    const context = contextOver(ethereum)
    for (let index = 0; index < 10; index++) {
      const { mountId } = await row.mount(context, 'web3', MAIN, 'p') as MountOk
      await row.read(context, mountId, '/x', '', 0, 10)
    }
    expect(budget.held).toBeLessThanOrEqual(3 * MIB)
    const before = calls(ethereum)
    const again = await row.read(context, 'm1', '/x', '', 0, 10) as Read
    expect(again.status).toBe(200)
    expect(again.bytes).toHaveLength(10)
    expect(calls(ethereum)).toBe(before + 1)
  })

  it('forgets the mount that was read longest ago when it keeps too many, and keeps one a page is still reading', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: pageOf(10) }, block: 5 })
    let next = 0
    const row = createWeb3Row({ newMountId: () => `m${++next}`, maxMounts: 3 })
    const context = contextOver(ethereum)
    for (let index = 0; index < 3; index++) await row.mount(context, 'web3', MAIN, 'p')
    await row.read(context, 'm1', '/x', '', 0, 10)
    await row.mount(context, 'web3', MAIN, 'p')
    await expect(row.read(context, 'm2', '/x', '', 0, 10)).rejects.toMatchObject({ code: 'invalid' })
    expect(((await row.read(context, 'm1', '/x', '', 0, 10)) as Read).status).toBe(200)
  })

  it('lets go of a forgotten mount\'s bytes', async () => {
    const ethereum = fakeEthereum({ contracts: { [MAIN]: pageOf(1000) }, block: 5 })
    const budget = new ByteBudget(LIMITS.keptBytes)
    let next = 0
    const row = createWeb3Row({ newMountId: () => `m${++next}`, maxMounts: 1, budget })
    const context = contextOver(ethereum)
    const { mountId } = await row.mount(context, 'web3', MAIN, 'p') as MountOk
    await row.read(context, mountId, '/x', '', 0, 10)
    expect(budget.held).toBeGreaterThan(1000)
    await row.mount(context, 'web3', MAIN, 'p')
    expect(budget.held).toBe(0)
  })
})

describe('a name whose record cannot be read', () => {
  const provenance = { by: 'a fixture name service', proven: false }

  /** An Ethereum whose Universal Resolver answers a call with `answer`, and whose name service holds no record, so the `.eth` name falls back to its address. */
  function resolving (answer: () => unknown): { readonly use: OrivonUse, readonly asked: () => number } {
    let asked = 0
    const service = { code: 'NAMES_0_2', resolve: async () => await Promise.resolve({ ownerDefault: null, records: [], provenance }) }
    const node = {
      code: 'ETH_NET_0_1_READONLY',
      blockNumber: async () => await Promise.resolve(10),
      getBlock: async () => await Promise.resolve({ number: 10 }),
      getCode: async () => await Promise.resolve(Uint8Array.of(0x60)),
      call: async (transaction: { to: string }) => {
        if (transaction.to.toLowerCase() !== UNIVERSAL_RESOLVER) return await Promise.resolve({ data: bytesAnswer('x'), revert: null, offchainLookup: null })
        asked++
        return await Promise.resolve(answer())
      }
    }
    const use = (async (code: string) => (code === 'NAMES_0_2_READONLY' ? service : node) as unknown as CodeHandle) as unknown as OrivonUse
    return { use, asked: () => asked }
  }

  const answered = (result: Uint8Array) => ({ data: encode(['bytes', 'address'], [result, UNIVERSAL_RESOLVER]), revert: null, offchainLookup: null })
  const reverted = (selector: string) => ({ data: null, revert: Uint8Array.of(...Array.from(selector.match(/../g) ?? [], (pair) => parseInt(pair, 16)), 0, 0), offchainLookup: null })

  it.each([
    ['an address record that is not an address', () => answered(Uint8Array.of(1, 2, 3))],
    ['an answer that is not a result and a resolver', () => ({ data: Uint8Array.of(1, 2, 3), revert: null, offchainLookup: null })],
    ['a revert the Universal Resolver has no name for', () => reverted('deadbeef')]
  ])('is refused for %s, which asking again would not change', async (_label, answer) => {
    const world = resolving(answer)
    const mounted = await createWeb3Row().mount(contextOver({ use: world.use }), 'web3', 'bad.eth', 'p') as MountFailed
    expect(mounted.problem).toBe('refused')
    expect(mounted.detail).toBe('The record of this name is not something web3:// can read.')
    expect(world.asked()).toBe(1)
  })

  it('is still a try again when the Universal Resolver cannot be reached at all', async () => {
    const world = resolving(() => { throw Object.assign(new Error('timeout'), { code: 'timeout' }) })
    const mounted = await createWeb3Row().mount(contextOver({ use: world.use }), 'web3', 'bad.eth', 'p') as MountFailed
    expect(mounted.problem).toBe('unavailable')
  })
})
