// What the host does with the rows main sent: the group a name's top-level domain selects, the outcome a front is told, the walk a mount reuses, and the
// walk that is shared while it runs. The rows are asked through a fake asker, so each case says which row asked what and which answer ended the chain.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import type { Protocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createIntegrationNames } from '../integration-names.js'
import { HANDOFF_TTL_MS, MAX_HANDOFFS, createNameChains } from '../name-chains.js'
import type { NameChains } from '../name-chains.js'
import type { NameChainEntry, NameResolverEntry } from '../protocol.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ETH = describeProtocol({ id: 'eth-chains', schemes: [], topLevelDomains: ['eth'] })
const SOL = describeProtocol({ id: 'sol-chains', schemes: [], topLevelDomains: ['sol'] })
const FOUND = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }
const NOTHING = { ownerDefault: null, records: [] }
const ADDRESSES = { ownerDefault: null, records: [{ type: 'ipv4', value: '93.184.216.34' }] }
const ROUTE = { tunnelled: false, allowLoopback: false, budgetMs: () => 5000, log: () => {} }
const ENS_RECORDS: NameRecord[] = [{ type: 'ipfs', key: 'contenthash', pointer: { kind: 'ipfs', cid: CID }, provenance: { via: 'fixture' } } as unknown as NameRecord]

const row = (namespace: string, handle: string, extra: Partial<NameResolverEntry> = {}): NameResolverEntry => ({ namespace, handle, name: `Names ${handle}`, reaches: false, ...extra })
const ENS_ROW = row('.eth', 'r0', { own: true })

interface Asked { readonly handle: string, readonly code: string, readonly host: string }

/** The chains over `entries`, a `.eth` protocol whose own resolver answers `own`, and a fake asker that answers by handle. */
function chainsOver (entries: readonly NameChainEntry[], answers: Record<string, unknown>, own: () => Promise<NameRecord[]> = async () => ENS_RECORDS, protocols: readonly Protocol[] = [defineProtocol(ETH, { resolvers: [{ id: 'built-in', namespaces: ['.eth'], resolve: own } as NameResolver] })]): { readonly chains: NameChains, readonly asked: Asked[], readonly names: ReturnType<typeof createIntegrationNames>, readonly registry: ProtocolRegistry } {
  const asked: Asked[] = []
  const asker = {
    ask: async (call: { readonly provider: string, readonly code: string, readonly args: readonly string[] }) => {
      asked.push({ handle: call.provider, code: call.code, host: call.args[0] ?? '' })
      const answer = answers[call.provider]
      if (answer instanceof Error) throw answer
      return answer ?? NOTHING
    }
  }
  const names = createIntegrationNames(entries, asker as never)
  const chains = createNameChains(protocols, names, ROUTE)
  return { chains, asked, names, registry: new ProtocolRegistry(chains.protocols) }
}

afterEach(() => { vi.useRealTimers() })

describe('the group a host\'s last label selects', () => {
  it('asks the rows of the label\'s own group in their order, and the `*` rows only when the label has no group', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1'), row('*', 'r2'), row('.xyz', 'r3')], { r1: NOTHING, r2: FOUND, r3: FOUND })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(asked.map((entry) => entry.handle)).toEqual(['r1'])
    asked.length = 0
    expect(await chains.outcome('a.zed')).toEqual({ kind: 'content' })
    expect(asked.map((entry) => entry.handle)).toEqual(['r2'])
  })

  it('walks the host\'s own resolvers alone for a namespace they serve whose group has no row', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    expect(await chains.outcome('vitalik.eth')).toEqual({ kind: 'content' })
    expect(asked).toEqual([])
  })

  it('reads a name of every spelling of the dot as one name, and a host that is no name as the engine\'s or an invalid name', async () => {
    const { chains } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    expect(await chains.outcome('Bob.SOL')).toEqual({ kind: 'content' })
    expect(await chains.outcome('bob。sol')).toEqual({ kind: 'content' })
    expect(await chains.outcome('localhost')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('93.184.216.34')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('[2606:2800:220:1::1]')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('a.1')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('a..sol')).toEqual({ kind: 'stop', reason: 'invalid-name' })
    expect(await chains.outcome('bob.sol.')).toEqual({ kind: 'stop', reason: 'invalid-name' })
    expect(await chains.outcome('bad host.sol')).toEqual({ kind: 'stop', reason: 'invalid-name' })
  })
})

describe('the outcome of a name', () => {
  it('is the engine\'s when the engine row comes first or every row above it is off, and a row below the engine is never asked', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1', { state: 'off' }), { namespace: '.sol', kind: 'engine' }, row('.sol', 'r2')], { r1: FOUND, r2: FOUND })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'engine' })
    expect(asked).toEqual([])
  })

  it('is the engine\'s when the rows above it found nothing, and content when one of them found some', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1'), { namespace: '.sol', kind: 'engine' }], { r1: NOTHING })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'engine' })
    expect(asked.map((entry) => entry.handle)).toEqual(['r1'])
    const found = chainsOver([row('.sol', 'r1'), { namespace: '.sol', kind: 'engine' }], { r1: FOUND })
    expect(await found.chains.outcome('a.sol')).toEqual({ kind: 'content' })
  })

  it('is the address of a NAMES_0_3 row\'s answer, and nothing from a row asked over an older code', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1', { code: 'NAMES_0_3' })], { r1: ADDRESSES })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(asked[0]?.code).toBe('NAMES_0_3')
    const older = chainsOver([row('.sol', 'r1', { code: 'NAMES_0_2' })], { r1: ADDRESSES })
    expect(await older.chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
  })

  it('is content when a row says both content and addresses, and says so once', async () => {
    const told = vi.fn()
    const asker = { ask: async () => ({ ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [{ type: 'ipv4', value: '93.184.216.34' }] }) }
    const names = createIntegrationNames([row('.sol', 'r1', { code: 'NAMES_0_3' })], asker as never)
    const chains = createNameChains([], names, { ...ROUTE, log: told })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'content' })
    expect(await chains.outcome('b.sol')).toEqual({ kind: 'content' })
    expect(told).toHaveBeenCalledTimes(1)
  })

  it('is a stop for a row that is stopped or revoked, whichever places it takes, and its page names the row', async () => {
    for (const state of ['stopped', 'revoked'] as const) {
      const { chains, asked, registry } = chainsOver([row('.sol', 'r1', { state }), row('.sol', 'r2')], { r2: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
      expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: state })
      expect(asked).toEqual([])
      await expect(registry.resolve('a.sol')).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('Names r1') })
    }
  })

  it('is the failure of a row that failed, and the rows below it, and the engine, are not asked', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1'), row('.sol', 'r2'), { namespace: '.sol', kind: 'engine' }], { r1: new ResolutionError('unverifiable', 'it lied'), r2: FOUND })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'unverifiable' })
    expect(asked.map((entry) => entry.handle)).toEqual(['r1'])
  })

  it('is a stop of "unavailable" for a row main could not reach, never the engine\'s', async () => {
    const { chains } = chainsOver([row('.sol', 'r1'), { namespace: '.sol', kind: 'engine' }], { r1: new Error('main is gone') })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'unavailable' })
  })

  it('is a stop of "not-found" when every row had nothing, and of "unavailable" when no row is on', async () => {
    const { chains } = chainsOver([row('.sol', 'r1'), row('.sol', 'r2')], {})
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
    const off = chainsOver([row('.sol', 'r1', { state: 'off' })], {})
    expect(await off.chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
  })

  it('has the host\'s own row answer in its place, above or below installed rows, and ends at its proven failure whichever place it takes', async () => {
    const above = chainsOver([row('.eth', 'r1'), ENS_ROW], { r1: NOTHING })
    expect(await above.chains.outcome('a.eth')).toEqual({ kind: 'content' })
    expect(above.asked.map((entry) => entry.handle)).toEqual(['r1'])
    const failing = async (): Promise<NameRecord[]> => { throw new ResolutionError('unverifiable', 'the proof failed') }
    for (const rows of [[ENS_ROW, row('.eth', 'r1')], [row('.eth', 'r1'), ENS_ROW]]) {
      const { chains } = chainsOver(rows, { r1: NOTHING }, failing)
      expect(await chains.outcome('a.eth')).toEqual({ kind: 'stop', reason: 'unverifiable' })
    }
  })

  it('is the engine\'s for an `.eth` group whose own row is followed by the engine, when ENS found nothing', async () => {
    const { chains } = chainsOver([ENS_ROW, { namespace: '.eth', kind: 'engine' }], {}, async () => [])
    expect(await chains.outcome('a.eth')).toEqual({ kind: 'engine' })
  })

  it('gives up when the signal says so, which is not the failure of a row', async () => {
    const { chains } = chainsOver([row('.sol', 'r1')], {})
    const stopped = new AbortController()
    stopped.abort()
    await expect(chains.outcome('a.sol', stopped.signal)).rejects.toBeDefined()
  })

  it('serves a name no resolver of the namespace has through the registry as not found, and does not serve one the engine takes', async () => {
    const { registry } = chainsOver([row('.sol', 'r1'), { namespace: '.sol', kind: 'engine' }], { r1: NOTHING }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    await expect(registry.resolve('a.sol')).rejects.toMatchObject({ failure: 'unavailable', message: expect.stringContaining('a.sol') })
  })
})

describe('the walk a front\'s question leaves for the mount that follows', () => {
  it('is used by the next load of the name once, so a name a front asked about is asked of its resolvers once', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'content' })
    await registry.resolve('a.sol')
    expect(asked).toHaveLength(1)
    await registry.resolve('a.sol')
    expect(asked).toHaveLength(2)
  })

  it('answers a question that comes while an answer waits from that answer, and walks a stop again', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1'), row('.zed', 'r2')], { r1: FOUND, r2: new ResolutionError('unavailable', 'down') })
    await chains.outcome('a.sol')
    await chains.outcome('a.sol')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1'])
    await chains.outcome('a.zed')
    await chains.outcome('a.zed')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1', 'r2', 'r2'])
  })

  it('walks a name again once its answer is older than the time it waits', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    await chains.outcome('a.sol')
    vi.setSystemTime(Date.now() + HANDOFF_TTL_MS + 1)
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(2)
  })

  it('is shared by questions asked while it runs', async () => {
    let release: (value: unknown) => void = () => {}
    const gate = new Promise((resolve) => { release = resolve })
    const asked: string[] = []
    const asker = { ask: async (call: { readonly provider: string }) => { asked.push(call.provider); await gate; return FOUND } }
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const both = Promise.all([chains.outcome('a.sol'), chains.outcome('a.sol')])
    release(undefined)
    expect(await both).toEqual([{ kind: 'content' }, { kind: 'content' }])
    expect(asked).toEqual(['r1'])
  })

  it('is dropped by a change of the list, so a mount after the person\'s edit asks the rows they now have', async () => {
    const { chains, asked, names, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND, r2: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    await chains.outcome('a.sol')
    names.set([row('.sol', 'r2')])
    await registry.resolve('a.sol')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1', 'r2'])
  })

  it('is not used by a load that asks for something else than the records of a plain load, and is dropped by it', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    await chains.outcome('a.sol')
    await registry.resolve('a.sol', undefined, undefined, { ccipRead: false } as never).catch(() => undefined)
    expect(asked).toHaveLength(2)
    await registry.resolve('a.sol')
    expect(asked).toHaveLength(3)
  })

  it('is forgotten after its time, so a name mounted long after is walked again', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    await chains.outcome('a.sol')
    vi.setSystemTime(Date.now() + HANDOFF_TTL_MS + 1)
    await registry.resolve('a.sol')
    expect(asked).toHaveLength(2)
  })

  it('keeps at most the most recent answers, the oldest first dropped', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    for (let index = 0; index < MAX_HANDOFFS + 1; index++) await chains.outcome(`n${String(index)}.sol`)
    asked.length = 0
    await registry.resolve('n0.sol')
    expect(asked).toHaveLength(1)
    await registry.resolve(`n${String(MAX_HANDOFFS)}.sol`)
    expect(asked).toHaveLength(1)
  })

  it('is a stop the next load reads, so a failing name is not walked a second time by its page', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: new ResolutionError('unverifiable', 'it lied') }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'unverifiable' })
    await expect(registry.resolve('a.sol')).rejects.toMatchObject({ failure: 'unverifiable' })
    expect(asked).toHaveLength(1)
  })
})

describe('the budget of a walk a front asks for', () => {
  it('is the route\'s own: a resolver that never answers ends as "unavailable" when the name\'s time is up', async () => {
    const asker = { ask: async (_call: unknown, signal?: AbortSignal) => await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) }) }
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), { ...ROUTE, budgetMs: () => 20 })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'unavailable' })
  })
})
