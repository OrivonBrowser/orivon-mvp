// The walk a front's question starts is listed as a load while it runs: a name that is slow to resolve shows its name step on the loading screen before any mount
// of the name exists, and the mount that takes the walk replaces that load with its own.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { LoadProgress } from '../../resolution/progress.js'
import type { LoadSteps } from '../../resolution/progress.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createIntegrationNames } from '../integration-names.js'
import { HANDOFF_TTL_MS, createNameChains } from '../name-chains.js'
import type { NameChains } from '../name-chains.js'
import { ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ETH = describeProtocol({ id: 'eth-listing', schemes: [], topLevelDomains: ['eth'] })
const RECORDS: NameRecord[] = [{ type: 'ipfs', key: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } } as unknown as NameRecord]

afterEach(() => { vi.useRealTimers() })

interface Held {
  readonly chains: NameChains
  readonly registry: ProtocolRegistry
  /** The loads the walks were listed as: the host each was asked for, and the load itself. */
  readonly listed: Array<{ readonly host: string, readonly progress: LoadProgress }>
  readonly answer: (records: NameRecord[]) => void
  readonly fail: (error: Error) => void
}

/** Chains whose one resolver, the host's own for `.eth`, holds every question until the test answers it, saying a line first. */
function heldChains (): Held {
  let settle: { readonly resolve: (records: NameRecord[]) => void, readonly reject: (error: Error) => void } | undefined
  const resolver: NameResolver = {
    id: 'built-in',
    namespaces: ['.eth'],
    resolve: async (_name, signal, report) => {
      report?.('Asking your Ethereum node')
      return await new Promise<NameRecord[]>((resolve, reject) => {
        settle = { resolve, reject }
        signal?.addEventListener('abort', () => { reject(signal.reason) }, { once: true })
      })
    }
  }
  const listed: Held['listed'] = []
  const names = createIntegrationNames([], { ask: async () => ({}) } as never)
  const chains = createNameChains([defineProtocol(ETH, { resolvers: [resolver] })], names, {
    allowLoopback: false,
    budgetMs: () => 5000,
    log: () => {},
    listWalk: (progress, host) => { listed.push({ host, progress }) }
  })
  return {
    chains,
    registry: new ProtocolRegistry(chains.protocols),
    listed,
    answer: (records) => { settle?.resolve(records) },
    fail: (error) => { settle?.reject(error) }
  }
}

const stepsOf = (held: Held, at = 0): LoadSteps => (held.listed[at]?.progress as LoadProgress).snapshot()
const asked = async (held: Held, host: string): Promise<Awaited<ReturnType<NameChains['outcome']>>> => await held.chains.outcome(host)

describe('the walk a front asked for', () => {
  it('is listed as a load of the host the question named from its first step, saying what the resolver says, with the title a mount\'s name step carries', async () => {
    const held = heldChains()
    const outcome = asked(held, 'Slow.eth')
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    expect(held.listed[0]?.host).toBe('Slow.eth')
    const [resolver] = held.chains.protocols[0]?.resolvers ?? []
    expect(stepsOf(held)).toMatchObject({ steps: [{ stage: 'name', by: resolver?.title, label: 'Finding where slow.eth points', state: 'running', detail: 'Asking your Ethereum node' }] })
    expect(stepsOf(held).ended).toBeUndefined()
    held.answer(RECORDS)
    expect(await outcome).toEqual({ kind: 'content' })
  })

  it('is one load for every question that waits on it', async () => {
    const held = heldChains()
    const first = asked(held, 'slow.eth')
    const second = asked(held, 'slow.eth')
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    held.answer(RECORDS)
    await Promise.all([first, second])
    expect(held.listed).toHaveLength(1)
  })

  it('stays open after content, for the mount that takes the walk, and is closed when the mount reads the name', async () => {
    const held = heldChains()
    const outcome = asked(held, 'slow.eth')
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    held.answer(RECORDS)
    await outcome
    expect(stepsOf(held)).toMatchObject({ steps: [{ state: 'done' }] })
    expect(stepsOf(held).ended).toBeUndefined()
    const mount = new LoadProgress()
    await held.registry.resolve('slow.eth', undefined, mount)
    expect(stepsOf(held).ended).toBe('loaded')
    expect(held.listed).toHaveLength(1)
    // The mount lists its own name step on the load it makes, from the end the walk left: the resolver, held for ever here, is not asked again.
    expect(mount.snapshot().steps).toMatchObject([{ stage: 'name', state: 'done' }])
  })

  it('is closed when no mount takes the walk in the time a walk waits for one', async () => {
    vi.useFakeTimers()
    const held = heldChains()
    const outcome = asked(held, 'slow.eth')
    await vi.advanceTimersByTimeAsync(0)
    held.answer(RECORDS)
    await outcome
    await vi.advanceTimersByTimeAsync(HANDOFF_TTL_MS - 1)
    expect(stepsOf(held).ended).toBeUndefined()
    await vi.advanceTimersByTimeAsync(1)
    expect(stepsOf(held).ended).toBe('loaded')
  })

  it('is closed failed with the reason when the chain stopped', async () => {
    const held = heldChains()
    const outcome = asked(held, 'slow.eth')
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    held.fail(new ResolutionError('unavailable', 'the node did not answer'))
    expect(await outcome).toEqual({ kind: 'stop', reason: 'unavailable' })
    expect(stepsOf(held)).toMatchObject({ ended: 'failed', steps: [{ state: 'failed', detail: 'the node did not answer' }] })
  })

  it('is closed failed when the question that waited for it was given up and the walk stopped with it', async () => {
    const held = heldChains()
    const gone = new AbortController()
    const outcome = held.chains.outcome('slow.eth', gone.signal)
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    gone.abort()
    await expect(outcome).rejects.toThrow()
    await vi.waitFor(() => { expect(stepsOf(held).ended).toBe('failed') })
  })

  it('is not made again for an end the host kept: the question is answered from it', async () => {
    const held = heldChains()
    const outcome = asked(held, 'slow.eth')
    await vi.waitFor(() => { expect(held.listed).toHaveLength(1) })
    held.answer(RECORDS)
    await outcome
    expect(await held.chains.outcome('slow.eth')).toEqual({ kind: 'content' })
    expect(held.listed).toHaveLength(1)
  })

  it('is listed for no one when the host was not told to', async () => {
    const names = createIntegrationNames([], { ask: async () => ({}) } as never)
    const resolver: NameResolver = { id: 'built-in', namespaces: ['.eth'], resolve: async () => RECORDS }
    const chains = createNameChains([defineProtocol(ETH, { resolvers: [resolver] })], names, { allowLoopback: false, budgetMs: () => 5000, log: () => {} })
    expect(await chains.outcome('slow.eth')).toEqual({ kind: 'content' })
  })
})
