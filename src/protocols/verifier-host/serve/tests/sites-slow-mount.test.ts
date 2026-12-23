// A mount's time is for silence: content that arrives, or a node that is starting, is waited on; a source that gives nothing is not.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { ResolutionError } from '../../../resolution/records.js'
import type { NameRecord } from '../../../resolution/records.js'
import type { DataGatherer, MountedSite, NameResolver } from '../../../resolution/providers.js'
import { setMode } from '../../../resolution/load-order.js'
import { ProtocolRegistry } from '../../../registry.js'
import { defineProtocol } from '../../../protocol.js'
import { ENS } from '../../../tests/ens-descriptor.js'
import { failedLoadingContent, timedOutLoadingContent } from '../sites.js'
import { bytesArrived, whileNodeStarts } from '../../mount-progress.js'
import { DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { rowOf, sitesOf } from './ipfs-row.test-helpers.js'
import { ipfsContent } from '../../../resolution/tests/content-pointers.test-helpers.js'

const P = 'https://top.example'
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const record: NameRecord = { type: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } }
const GATEWAYS_ON = setMode(DEFAULT_WITH_IPFS, GATEWAYS_ROW_ID, 'on')
const site: MountedSite = { gatherer: 'stub', root: { identity: `cid:${CID}` }, pointers: [], open: async () => { throw new Error('unused') }, ddoc: () => ({ status: 'met', refusals: [] }) }

describe('a mount whose content is slow', () => {
  afterEach(() => { vi.useRealTimers() })

  /** A registry whose gatherer gives nothing until `release`, or until the mount is aborted. */
  function slow (): { registry: ProtocolRegistry, release: () => void } {
    let release: () => void = () => {}
    const held = new Promise<void>((resolve) => { release = resolve })
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = {
      id: 'stub',
      supports: () => true,
      mount: async (_name, _records, signal) => await new Promise<MountedSite>((resolve, reject) => {
        signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'aborted')) })
        void held.then(() => { resolve(site) })
      })
    }
    return { registry: new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), release: () => { release() } }
  }

  it('that gives nothing fails when the deadline ends, and says it was time that ran out', async () => {
    vi.useFakeTimers()
    const sites = sitesOf(slow().registry, Date.now, 45_000)
    const failed = sites.get('a.eth', P).then(() => undefined, (error: unknown) => error)
    await vi.advanceTimersByTimeAsync(45_000 + 500)
    const error = await failed
    expect(failedLoadingContent(error)).toBe(true)
    expect(timedOutLoadingContent(error)).toBe(true)
  })

  it('does not count the wait for a starting node, wherever in the mount it is made', async () => {
    vi.useFakeTimers()
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const gatherer: DataGatherer = {
      id: 'stub',
      supports: () => true,
      mount: async () => {
        await whileNodeStarts(new Promise<void>((resolve) => { setTimeout(resolve, 20_000) }))
        await new Promise<void>((resolve) => { setTimeout(resolve, 40_000) })
        return site
      }
    }
    const sites = sitesOf(new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources: [rowOf(gatherer)] })]), Date.now, 45_000)
    const mounted = sites.get('a.eth', P)
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await mounted).site.root).toBe(site.root)
  })
})

describe('a row of the walk inside a slow mount', () => {
  afterEach(() => { vi.useRealTimers() })

  const after = async (ms: number): Promise<void> => { await new Promise<void>((resolve) => { setTimeout(resolve, ms) }) }
  /** `count` arrivals of bytes, ten seconds apart. */
  async function trickle (count: number): Promise<void> {
    for (let i = 0; i < count; i++) {
      await after(10_000)
      bytesArrived()
    }
  }
  /** A row that does `work` and then has the site, unless its limit ends it first. */
  function gathererOf (id: string, work: () => Promise<void>): DataGatherer & { readonly asked: () => number } {
    let asked = 0
    return {
      id,
      supports: () => true,
      asked: () => asked,
      mount: async (_name, _records, signal) => await new Promise<MountedSite>((resolve, reject) => {
        asked++
        signal?.addEventListener('abort', () => { reject(new ResolutionError('unavailable', 'aborted')) })
        void work().then(() => { resolve({ ...site, gatherer: id }) })
      })
    }
  }
  /** The mount of a name with one row, or with a second that would answer at once. */
  function mounting (first: DataGatherer, second?: DataGatherer): Promise<{ readonly servedBy?: string, readonly error?: unknown }> {
    const resolver: NameResolver = { id: 'stub', namespaces: ['.eth'], resolve: async () => [record] }
    const sources = [rowOf(first), ...(second === undefined ? [] : [rowOf(second, GATEWAYS_ROW_ID)])]
    const registry = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [resolver], sources })])
    const sites = sitesOf(registry, Date.now, 45_000, undefined, undefined, undefined, GATEWAYS_ON)
    return sites.get('a.eth', P).then((mounted) => ({ servedBy: mounted.site.gatherer }), (error: unknown) => ({ error }))
  }
  const quick = (): ReturnType<typeof gathererOf> => gathererOf('second', async () => {})

  it('is waited on while bytes arrive, past the time a silent one has', async () => {
    vi.useFakeTimers()
    const done = mounting(gathererOf('first', async () => { await trickle(6) }))
    await vi.advanceTimersByTimeAsync(61_000)
    expect((await done).servedBy).toBe('first')
  })

  it('gives way at its share when it is silent', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await new Promise<void>(() => {}) }), second)
    await vi.advanceTimersByTimeAsync(22_000)
    expect(second.asked()).toBe(0)
    await vi.advanceTimersByTimeAsync(1_000)
    expect((await done).servedBy).toBe('second')
  })

  it('is not dropped for the next row while bytes arrive', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await trickle(4) }), second)
    await vi.advanceTimersByTimeAsync(41_000)
    expect((await done).servedBy).toBe('first')
    expect(second.asked()).toBe(0)
  })

  it('ends at the hard limit of the mount, whatever still arrives', async () => {
    vi.useFakeTimers()
    let ended = false
    const done = mounting(gathererOf('first', async () => { await trickle(100) })).then((outcome) => { ended = true; return outcome })
    await vi.advanceTimersByTimeAsync(134_000)
    expect(ended).toBe(false)
    await vi.advanceTimersByTimeAsync(3_000)
    expect((await done).error).toMatchObject({ failure: 'unavailable' })
  })

  it('does not pay for the start of its node out of its share', async () => {
    vi.useFakeTimers()
    const second = quick()
    const done = mounting(gathererOf('first', async () => { await whileNodeStarts(after(20_000)); await after(10_000) }), second)
    await vi.advanceTimersByTimeAsync(31_000)
    expect((await done).servedBy).toBe('first')
    expect(second.asked()).toBe(0)
  })
})
