import { describe, expect, it, vi } from 'vitest'
import type { UseCall, UseRouter } from '../../../../broker/use-contracts.js'
import { publishedRootsThrough } from '../published-roots.js'

const A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const B = 'bafybeiedzixpciwncii3tkkb6qwmkkqhxdlo2tz5pf7tmu3yziqztxestu'
const SITE = 'https://site.example'
const NOW = 1_000_000
const never = new AbortController().signal

const routerOf = (call: UseRouter['call']): Pick<UseRouter, 'call'> => ({ call })
const entry = (cid: string, announced: string): Record<string, unknown> => ({ cid, held: 'this-computer', announced, names: [], pin: { state: 'none' } })

describe('publishedRootsThrough', () => {
  it('asks the publish group as the caller itself and lists the roots the node announces, `pending` among them', async () => {
    const seen: UseCall[] = []
    const roots = publishedRootsThrough(routerOf(async (call) => { seen.push(call); return { relay: 'none', sites: [entry(A, 'yes'), entry(B, 'pending'), entry('bafkreigh2akiscaildcqabsyg3dfr6chu3fgpregiymsck7e7aqa4s52zy', 'no')] } }), () => NOW)
    expect(await roots(SITE, never, 5000)).toEqual([A, B])
    expect(seen).toEqual([{ caller: SITE, depth: 1, deadlineAt: NOW + 5000, code: 'IPFS_0_2', fn: 'published', args: [] }])
  })

  it('reads nothing from an answer that is no list', async () => {
    for (const answer of [undefined, null, 'x', { sites: 'x' }, { sites: [null, 4, { cid: 4, announced: 'yes' }] }]) {
      expect(await publishedRootsThrough(routerOf(async () => answer), () => NOW)(SITE, never)).toEqual([])
    }
  })

  it('says none for a provider that refuses the call, and rejects for one that could not answer: never "announces none"', async () => {
    for (const code of ['denied', 'invalid']) {
      const refused = publishedRootsThrough(routerOf(vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code }))), () => NOW)
      expect(await refused(SITE, never)).toEqual([])
    }
    for (const code of ['unavailable', 'timeout', 'closed', 'limit']) {
      const down = publishedRootsThrough(routerOf(vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code }))), () => NOW)
      await expect(down(SITE, never)).rejects.toMatchObject({ code: 'unavailable' })
    }
  })
})
