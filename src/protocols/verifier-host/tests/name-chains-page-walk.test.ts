// A front's question about a name and the mount of the same name that the person's tab starts reach the host together. The question asks the rows in the
// lane every name a page embeds asks in, and can wait for room there for as long as those names take; the mount asks in the page lane. The question is
// answered by the mount's walk the moment that ends, so the page the person opened never waits behind the page's own names.

import { describe, expect, it, vi } from 'vitest'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { createIntegrationNames } from '../integration-names.js'
import { createNameChains } from '../name-chains.js'
import type { NameResolverEntry } from '../protocol.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const SOL = describeProtocol({ id: 'sol-page-walk', schemes: [], topLevelDomains: ['sol'] })
const FOUND = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }
const ROUTE = { tunnelled: false, allowLoopback: false, budgetMs: () => 5000, log: () => {} }
const ROW: NameResolverEntry = { namespace: '.sol', handle: 'r1', name: 'Names r1', reaches: false }

interface Call { readonly host: string, readonly lane: string | undefined, readonly signal: AbortSignal | undefined }

/**
 * Resolvers that answer a call in the page lane at once, and a call in the other lane never: it ends only when the call is aborted, as a call waiting for
 * room behind a page's slow names does. `holdPage` keeps the page lane's calls too, until `release()`.
 */
function crowded (holdPage = false): { readonly chains: ReturnType<typeof createNameChains>, readonly registry: ProtocolRegistry, readonly calls: Call[], readonly release: () => void } {
  const calls: Call[] = []
  let release: () => void = () => {}
  const open = holdPage ? new Promise<void>((resolve) => { release = resolve }) : Promise.resolve()
  const asker = {
    ask: async (call: { readonly args: readonly string[], readonly lane?: 'page' }, signal?: AbortSignal): Promise<unknown> => {
      calls.push({ host: call.args[0] ?? '', lane: call.lane, signal })
      if (call.lane === 'page') {
        await open
        return FOUND
      }
      return await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
    }
  }
  const chains = createNameChains([defineProtocol(SOL, { resolvers: [] })], createIntegrationNames([ROW], asker as never), ROUTE)
  return { chains, registry: new ProtocolRegistry(chains.protocols), calls, release }
}

describe('a front\'s question for the name of a page the person opens', () => {
  it('is answered by the mount\'s walk in the page lane while its own ask still waits for room, and its own ask is stopped', async () => {
    const { chains, registry, calls } = crowded()
    const question = chains.outcome('a.sol')
    await vi.waitFor(() => { expect(calls.map((call) => call.lane)).toEqual([undefined]) })
    await registry.resolve('a.sol', undefined, undefined, { lane: 'page' })
    expect(await question).toEqual({ kind: 'content' })
    expect(calls.map((call) => call.lane)).toEqual([undefined, 'page'])
    expect(calls[0]?.signal?.aborted).toBe(true)
  })

  it('is answered when a mount of the name that was already walking in the page lane ends', async () => {
    const { chains, registry, calls, release } = crowded(true)
    const mount = registry.resolve('a.sol', undefined, undefined, { lane: 'page' })
    await vi.waitFor(() => { expect(calls.map((call) => call.lane)).toEqual(['page']) })
    const question = chains.outcome('a.sol')
    await vi.waitFor(() => { expect(calls.map((call) => call.lane)).toEqual(['page', undefined]) })
    release()
    await mount
    expect(await question).toEqual({ kind: 'content' })
    expect(calls[1]?.signal?.aborted).toBe(true)
  })

  it('is left to its own walk by a mount of the name that asks for something else than the records of a plain load, and by a mount of another name', async () => {
    const { chains, registry, calls } = crowded()
    const leave = new AbortController()
    const question = chains.outcome('a.sol', leave.signal)
    await vi.waitFor(() => { expect(calls).toHaveLength(1) })
    await registry.resolve('a.sol', undefined, undefined, { lane: 'page', ccipRead: false } as never)
    await registry.resolve('b.sol', undefined, undefined, { lane: 'page' })
    expect(calls[0]?.signal?.aborted).toBe(false)
    leave.abort(new Error('closed'))
    await expect(question).rejects.toThrow('closed')
    expect(calls[0]?.signal?.aborted).toBe(true)
  })
})
