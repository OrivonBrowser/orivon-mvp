import { describe, expect, it } from 'vitest'
import type { OrivonUse } from '../../contracts/index.js'
import { LIMITS, MIB } from '../../protocols/web3/limits.js'
import { MAIN, OTHER, manualContract, resourceContract } from '../../protocols/web3/tests/synthetic.test-helpers.js'
import { createWeb3Row } from '../row.js'
import { contextOver, fakeEthereum } from './fake-ethereum.js'

interface MountOk { mountId: string }
interface Read { status: number, bytes: Uint8Array }

const calls = (ethereum: { readonly seen: readonly { readonly fn: string }[] }): number => ethereum.seen.filter((seen) => seen.fn === 'call').length
const tick = async (ms = 5): Promise<void> => { await new Promise((resolve) => { setTimeout(resolve, ms) }) }

describe('what the row keeps of one page when the pages of other partitions read through it', () => {
  it('is read again with one call to Ethereum, not one for each chunk of a body in chunks', async () => {
    const CHUNKS = 40
    const body = resourceContract((resource) => {
      const index = resource.length === 0 ? 1 : Number(resource[0]?.slice(1))
      return index < CHUNKS ? { body: 'v'.repeat(100), headers: { 'web3-next-chunk': `/c${index + 1}` } } : { body: 'v'.repeat(100) }
    })
    const page = manualContract({ '/big': new Uint8Array(MIB - 200).fill(2) })
    const victimEth = fakeEthereum({ contracts: { [MAIN]: body }, block: 7 })
    const otherEth = fakeEthereum({ contracts: { [OTHER]: page }, block: 7 })
    let next = 0
    const row = createWeb3Row({ newMountId: () => `m${++next}` })
    const victim = contextOver(victimEth)
    const { mountId } = await row.mount(victim, 'web3', MAIN, 'victim') as MountOk
    await row.read(victim, mountId, '/', '', 0, 100 * CHUNKS)
    const other = contextOver(otherEth)
    for (let index = 0; index < Math.ceil(LIMITS.keptBytes / MIB) + 6; index++) {
      const mounted = await row.mount(other, 'web3', OTHER, 'another') as MountOk
      await row.read(other, mounted.mountId, '/big', '', 0, 10)
    }
    const before = calls(victimEth)
    const slice = await row.read(victim, mountId, '/', '', 100 * (CHUNKS - 2) + 50, 50) as Read
    expect(slice.status).toBe(200)
    expect(calls(victimEth) - before).toBe(1)
  }, 60_000)
})

describe('the work two calls share, when the call that started it ends', () => {
  it('asks Ethereum for what is left through the call that still waits, not the one that ended', async () => {
    const main = resourceContract((resource) => (resource[0] === 'x' || resource[0] === 'y'
      ? { body: 'A'.repeat(100), headers: { 'web3-next-chunk': `web3://${OTHER}/c2` } }
      : { body: '404' }))
    const other = resourceContract(() => ({ body: 'B'.repeat(100) }))
    const ethA = fakeEthereum({ contracts: { [MAIN]: main, [OTHER]: other }, block: 7 })
    const ethB = fakeEthereum({ contracts: { [MAIN]: main, [OTHER]: other }, block: 7 })
    let open: () => void = () => undefined
    const gate = new Promise<void>((resolve) => { open = resolve })
    const gatedUse = (async (code: string) => {
      const handle = await (ethA.use as unknown as (code: string) => Promise<Record<string, (...args: unknown[]) => Promise<unknown>>>)(code)
      if (code !== 'ETH_NET_0_1_READONLY') return handle
      return {
        ...handle,
        getCode: async (...args: unknown[]) => {
          if (String(args[0]).toLowerCase() === OTHER) await gate
          return await (handle['getCode'] as (...given: unknown[]) => Promise<unknown>)(...args)
        }
      }
    }) as unknown as OrivonUse
    const row = createWeb3Row({ newMountId: () => 'm1' })
    const { mountId } = await row.mount(contextOver(ethB), 'web3', MAIN, 'p') as MountOk
    const endA = new AbortController()
    const readA = row.read(contextOver({ use: gatedUse }, endA.signal), mountId, '/x', '', 150, 50).then(() => 'answered', (error: { code?: string }) => error.code)
    await tick()
    const readB = row.read(contextOver(ethB), mountId, '/y', '', 150, 50) as Promise<Read>
    await tick()
    endA.abort()
    const endedAt = ethA.seen.length
    open()
    const b = await readB
    expect(await readA).toBe('aborted')
    expect(new TextDecoder().decode(b.bytes)).toBe('B'.repeat(50))
    expect(ethA.seen.slice(endedAt).filter((seen) => seen.fn === 'call')).toEqual([])
    expect(calls(ethB)).toBeGreaterThanOrEqual(1)
  })
})
