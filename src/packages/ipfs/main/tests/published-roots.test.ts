import { describe, expect, it, vi } from 'vitest'
import type { UseCall, UseRouter } from '../../../../broker/use-contracts.js'
import { writeContenthash } from '../../../../standards/record-writing.js'
import { publishedAddressesThrough } from '../published-roots.js'

const A = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const B = 'bafybeiedzixpciwncii3tkkb6qwmkkqhxdlo2tz5pf7tmu3yziqztxestu'
const SITE = 'https://site.example'
const NOW = 1_000_000
const never = new AbortController().signal

const routerOf = (call: UseRouter['call']): Pick<UseRouter, 'call'> => ({ call })
const entry = (cid: string, announced: string): Record<string, unknown> => ({ cid, held: 'this-computer', announced, names: [], pin: { state: 'none' } })

describe('publishedAddressesThrough', () => {
  const NAME = 'k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'
  const ask = { caller: SITE, origin: 'https://page.example', sender: 7, ms: 5000, signal: never }
  const spelled = (address: string): string => { const encoded = writeContenthash(address, ['ipfs']); if (!encoded.ok) throw new Error(address); return encoded.address }

  it('lists the ipns name of each key the site made and the ipfs address of each root it announces, asked as the site through its own route', async () => {
    const seen: UseCall[] = []
    const answer = publishedAddressesThrough(routerOf(async (call) => {
      seen.push(call)
      return call.fn === 'keys' ? [{ label: 'blog', name: NAME }] : { relay: 'none', sites: [entry(A, 'yes'), entry(B, 'no')] }
    }), () => NOW)
    expect(await answer(ask)).toEqual([spelled(`ipns://${NAME}`), spelled(`ipfs://${A}`)])
    expect(seen).toEqual([
      { caller: SITE, onBehalfOf: 'https://page.example', sender: 7, depth: 1, deadlineAt: NOW + 5000, code: 'IPFS_0_3', fn: 'keys', args: [] },
      { caller: SITE, onBehalfOf: 'https://page.example', sender: 7, depth: 1, deadlineAt: NOW + 5000, code: 'IPFS_0_2', fn: 'published', args: [] }
    ])
  })

  it('says none for the half that cannot be had, and nothing for answers that are no lists', async () => {
    const refuse = (code: string): UseRouter['call'] => vi.fn().mockRejectedValue(Object.assign(new Error('no'), { code }))
    expect(await publishedAddressesThrough(routerOf(refuse('unavailable')), () => NOW)(ask)).toEqual([])
    const keysOnly = publishedAddressesThrough(routerOf(async (call) => call.fn === 'keys' ? [{ label: 'a', name: NAME }, null, { name: 4 }] : await refuse('denied')(call, never)), () => NOW)
    expect(await keysOnly(ask)).toEqual([spelled(`ipns://${NAME}`)])
    for (const answer of [undefined, null, 'x', { sites: 'x' }, [4]]) expect(await publishedAddressesThrough(routerOf(async () => answer), () => NOW)(ask)).toEqual([])
  })
})
