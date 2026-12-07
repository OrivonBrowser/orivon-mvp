import { describe, expect, it, vi } from 'vitest'
import type { UseCall, UseRouter } from '../../../../broker/use-contracts.js'
import { keepsRootThrough } from '../kept-root.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const OTHER = 'bafybeiedzixpciwncii3tkkb6qwmkkqhxdlo2tz5pf7tmu3yziqztxestu'
const SITE = 'https://site.example'
const NOW = 1_000_000

function routerOf (call: UseRouter['call']): Pick<UseRouter, 'call'> {
  return { call }
}

describe('keepsRootThrough', () => {
  it('asks the store group for the pins as the caller itself, on the route of the origin and the tab the flow serves, and says whether the root is among them', async () => {
    const seen: UseCall[] = []
    const keeps = keepsRootThrough(routerOf(async (call) => { seen.push(call); return [OTHER, CID] }), () => NOW)
    expect(await keeps({ caller: SITE, origin: SITE, sender: 7, ms: 5000 }, CID)).toBe(true)
    expect(await keeps({ caller: SITE, ms: 5000 }, 'bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy')).toBe(false)
    expect(seen[0]).toEqual({ caller: SITE, onBehalfOf: SITE, sender: 7, depth: 1, deadlineAt: NOW + 5000, code: 'IPFS_0_2', fn: 'pins', args: [] })
    expect(seen[1]).toEqual({ caller: SITE, depth: 1, deadlineAt: NOW + 5000, code: 'IPFS_0_2', fn: 'pins', args: [] })
  })

  it('hands the router the end of interest of the flow, and one that never ends when it has none', async () => {
    const abandoned: AbortSignal[] = []
    const keeps = keepsRootThrough(routerOf(async (_call, signal) => { abandoned.push(signal); return [] }), () => NOW)
    const own = new AbortController()
    await keeps({ caller: SITE, ms: 1000, signal: own.signal }, CID)
    await keeps({ caller: SITE, ms: 1000 }, CID)
    expect(abandoned[0]).toBe(own.signal)
    expect(abandoned[1]?.aborted).toBe(false)
  })

  it('says nothing is kept when the provider refuses the call, and never that a store that could not answer holds nothing', async () => {
    for (const code of ['denied', 'invalid']) {
      const refused = keepsRootThrough(routerOf(vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code }))), () => NOW)
      expect(await refused({ caller: SITE, ms: 1000 }, CID)).toBe(false)
    }
    for (const code of ['unavailable', 'timeout', 'closed', 'limit']) {
      const down = keepsRootThrough(routerOf(vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code }))), () => NOW)
      await expect(down({ caller: SITE, ms: 1000 }, CID)).rejects.toMatchObject({ code: 'unavailable' })
    }
    const crashed = keepsRootThrough(routerOf(vi.fn().mockRejectedValue(new Error('boom'))), () => NOW)
    await expect(crashed({ caller: SITE, ms: 1000 }, CID)).rejects.toMatchObject({ code: 'unavailable' })
  })

  it('keeps nothing for an answer that is not a list', async () => {
    const keeps = keepsRootThrough(routerOf(async () => ({ pins: [CID] })), () => NOW)
    expect(await keeps({ caller: SITE, ms: 1000 }, CID)).toBe(false)
  })
})
