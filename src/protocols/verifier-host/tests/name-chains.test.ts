// What the host does with the rows main sent: the group a name's top-level domain selects, the outcome a front is told, the walk a mount reuses, and the
// walk that is shared while it runs. The rows are asked through a fake asker, so each case says which row asked what and which answer ended the chain.

import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineProtocol, describeProtocol } from '../../protocol.js'
import type { Protocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameRecord } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createFixtureSeam } from '../fixture-resolver.js'
import { createIntegrationNames } from '../integration-names.js'
import { FAILED_OUTCOME_TTL_MS, HANDOFF_TTL_MS, MAX_KEPT_OUTCOMES, OUTCOME_TTL_MS, createNameChains } from '../name-chains.js'
import type { NameChains } from '../name-chains.js'
import type { NameChainEntry, NameResolverEntry } from '../protocol.js'
import { ipfsContent } from '../../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ETH = describeProtocol({ id: 'eth-chains', schemes: [], topLevelDomains: ['eth'] })
const SOL = describeProtocol({ id: 'sol-chains', schemes: [], topLevelDomains: ['sol'] })
const FOUND = { ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [] }
const NOTHING = { ownerDefault: null, records: [] }
const ADDRESSES = { ownerDefault: null, records: [{ type: 'ipv4', value: '93.184.216.34' }] }
const ROUTE = { allowLoopback: false, budgetMs: () => 5000, log: () => {} }
const ENS_RECORDS: NameRecord[] = [{ type: 'ipfs', key: 'contenthash', pointer: ipfsContent(CID), provenance: { via: 'fixture' } } as unknown as NameRecord]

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

  it('is the address of a NAMES_0_3 row\'s answer, and a stop of "unavailable" for the addresses of a row asked over an older code, which cannot say them', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1', { code: 'NAMES_0_3' })], { r1: ADDRESSES })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(asked[0]?.code).toBe('NAMES_0_3')
    const older = chainsOver([row('.sol', 'r1', { code: 'NAMES_0_2' })], { r1: ADDRESSES })
    expect(await older.chains.outcome('a.sol')).toEqual({ kind: 'stop', reason: 'unavailable' })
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

  it('serves a name no resolver of the namespace has through the registry as not found, whether or not the engine row follows, and serves none the engine would take', async () => {
    for (const rows of [[row('.sol', 'r1')], [row('.sol', 'r1'), { namespace: '.sol', kind: 'engine' } as const]]) {
      const { registry, chains } = chainsOver(rows, { r1: NOTHING }, undefined, [defineProtocol(SOL, { resolvers: [] })])
      await expect(registry.resolve('a.sol')).rejects.toMatchObject({ failure: 'not-found', message: expect.stringContaining('a.sol'), said: 'No record was found for a.sol: Names r1 gave no usable answer.' })
      expect((await chains.outcome('a.sol')).kind).toBe(rows.length === 1 ? 'stop' : 'engine')
    }
  })
})

describe('the fixture seam of a test build, in place of a row at its turn', () => {
  const seam = createFixtureSeam({ 'fixture.sol': `ipfs://${CID}`, 'fixture.eth': `ipfs://${CID}`, 'fixture.xyz': `ipfs://${CID}` })

  /** The chains with the seam (or none), the answers each handle gives (nothing by default), and every call the rows were asked, whole. */
  function over (entries: readonly NameChainEntry[], fixtures: typeof seam | null = seam, answers: Record<string, unknown> = {}) {
    const calls: Array<{ readonly provider: string, readonly route?: string }> = []
    const asker = { ask: async (call: { readonly provider: string, readonly route?: string }) => { calls.push(call); return answers[call.provider] ?? NOTHING } }
    const protocols = [defineProtocol(ETH, { resolvers: [{ id: 'built-in', namespaces: ['.eth'], resolve: async () => [] } as NameResolver] }), defineProtocol(SOL, { resolvers: [] })]
    const chains = createNameChains(protocols, createIntegrationNames(entries, asker as never), { ...ROUTE, ...(fixtures === null ? {} : { fixtures }) })
    return { chains, calls, registry: new ProtocolRegistry(chains.protocols) }
  }

  it('answers in the place of the host\'s own row: a row above it is asked first, and the seam answers when it has nothing', async () => {
    const { chains, calls, registry } = over([row('.eth', 'r1'), ENS_ROW])
    expect(await chains.outcome('fixture.eth')).toEqual({ kind: 'content' })
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
    expect(await registry.resolve('fixture.eth')).toMatchObject({ row: 'r0' })
  })

  it('is never asked ahead of a row the person put above the host\'s own: that row answers the name', async () => {
    const { chains, calls, registry } = over([row('.eth', 'r1'), ENS_ROW], seam, { r1: FOUND })
    expect(await chains.outcome('fixture.eth')).toEqual({ kind: 'content' })
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
    expect(await registry.resolve('fixture.eth')).toMatchObject({ row: 'r1' })
  })

  it('asks no row below the one it stands in for, as the host\'s own resolvers would have ended the chain', async () => {
    const { chains, calls, registry } = over([ENS_ROW, row('.eth', 'r1')])
    expect(await chains.outcome('fixture.eth')).toEqual({ kind: 'content' })
    expect(calls).toEqual([])
    expect(await registry.resolve('fixture.eth')).toMatchObject({ row: 'r0' })
  })

  it('does not answer where the row it stands in for is off or the chain ends at the engine before it, as the host\'s own resolvers would not', async () => {
    expect(await over([row('.eth', 'r0', { own: true, state: 'off' })]).chains.outcome('fixture.eth')).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(await over([{ namespace: '.eth', kind: 'engine' }, ENS_ROW]).chains.outcome('fixture.eth')).toEqual({ kind: 'engine' })
  })

  it('stands in for the last row of a group with no row of the host\'s own, so every row above it answers first', async () => {
    const both = over([row('.sol', 'r1'), row('.sol', 'r2')])
    expect(await both.chains.outcome('fixture.sol')).toEqual({ kind: 'content' })
    expect(both.calls.map((call) => call.provider)).toEqual(['r1'])
    const above = over([row('.sol', 'r1'), row('.sol', 'r2')], seam, { r1: FOUND })
    expect(await above.registry.resolve('fixture.sol')).toMatchObject({ records: [{ pointer: { kind: 'content', type: 'ipfs' } }] })
    expect(above.calls.map((call) => call.provider)).toEqual(['r1'])
    expect(await over([row('.sol', 'r1')]).chains.outcome('fixture.sol')).toEqual({ kind: 'content' })
  })

  it('stands in for the row the suite named (`standIn`), wherever it is: the rows above it answer first, and the rows below it are never asked', async () => {
    const middle = over([row('.sol', 'r1'), row('.sol', 'r2', { standIn: true }), row('.sol', 'r3')])
    expect(await middle.chains.outcome('fixture.sol')).toEqual({ kind: 'content' })
    expect(middle.calls.map((call) => call.provider)).toEqual(['r1'])
    const first = over([row('.sol', 'r1', { standIn: true }), row('.sol', 'r2')])
    expect(await first.chains.outcome('fixture.sol')).toEqual({ kind: 'content' })
    expect(first.calls).toEqual([])
    const above = over([row('.sol', 'r1', { standIn: true }), row('.sol', 'r2')], seam, { r2: FOUND })
    expect(await above.registry.resolve('fixture.sol')).toMatchObject({ records: [{ pointer: { kind: 'content', type: 'ipfs' } }] })
    expect(above.calls).toEqual([])
  })

  it('prefers the host\'s own row to the one the suite named', async () => {
    const both = over([row('.eth', 'r1', { standIn: true }), ENS_ROW])
    expect(await both.chains.outcome('fixture.eth')).toEqual({ kind: 'content' })
    expect(both.calls.map((call) => call.provider)).toEqual(['r1'])
  })

  it('leaves every other name of the group to its rows, as they were', async () => {
    const { chains, calls } = over([row('.sol', 'r1')])
    expect(await chains.outcome('other.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
  })

  it('is credited to the handle of the host\'s own row when the group has one, and to none when it has not', async () => {
    const withOwn = over([row('.eth', 'r1'), ENS_ROW])
    expect(await withOwn.registry.resolve('fixture.eth')).toMatchObject({ row: 'r0' })
    const without = over([row('.sol', 'r1')])
    const found = await without.registry.resolve('fixture.sol')
    expect(found).not.toHaveProperty('row')
  })

  it('is credited to the handle of the row the suite named, so a page it loaded is held to that row\'s rating', async () => {
    const named = over([row('.sol', 'r1'), row('.sol', 'r2', { standIn: true }), row('.sol', 'r3')])
    expect(await named.registry.resolve('fixture.sol')).toMatchObject({ row: 'r2' })
  })

  it('has no say where a name has no group to take a turn in, though its map holds the name: it goes to the engine, as every name with no resolver does', async () => {
    const { chains } = over([row('.sol', 'r1')])
    expect(await chains.outcome('fixture.xyz')).toEqual({ kind: 'engine' })
  })

  it('is not there in a build with no seam: the name goes to the rows', async () => {
    const { chains, calls } = over([row('.sol', 'r1')], null)
    expect(await chains.outcome('fixture.sol')).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(calls.map((call) => call.provider)).toEqual(['r1'])
    const ens = over([row('.eth', 'r1'), ENS_ROW], null)
    expect(await ens.chains.outcome('fixture.eth')).toEqual({ kind: 'stop', reason: 'not-found' })
    expect(ens.calls.map((call) => call.provider)).toEqual(['r1'])
  })
})

describe('a walk on a tunnel\'s route', () => {
  it('asks a row naming the tunnel, so main serves the row and every call inside it as it serves the website', async () => {
    const calls: Array<{ readonly provider: string, readonly route?: string }> = []
    const asker = { ask: async (call: { readonly provider: string, readonly route?: string }) => { calls.push(call); return FOUND } }
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), { ...ROUTE, tunnel: 'nym' })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'content' })
    expect(calls).toMatchObject([{ provider: 'r1', route: 'nym' }])
  })

  it('names no tunnel on the direct route', async () => {
    const calls: Array<Record<string, unknown>> = []
    const asker = { ask: async (call: Record<string, unknown>) => { calls.push(call); return FOUND } }
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    await chains.outcome('a.sol')
    expect(Object.keys(calls[0] ?? {})).not.toContain('route')
  })

  it('refuses a row that opens a connection of its own, as it always did, and asks it not', async () => {
    const calls: unknown[] = []
    const asker = { ask: async (call: unknown) => { calls.push(call); return FOUND } }
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1', { reaches: true })], asker as never), { ...ROUTE, tunnel: 'socks5' })
    expect((await chains.outcome('a.sol')).kind).toBe('stop')
    expect(calls).toEqual([])
  })
})

describe('the row the registry says answered a name', () => {
  it('is the handle of the installed row whose records ended the chain, through the resolver that stands for the group, and none for a name no row answered', async () => {
    const { chains, registry } = chainsOver([row('.sol', 'r1'), row('.sol', 'r2')], { r1: NOTHING, r2: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    expect(await registry.resolve('bob.sol')).toMatchObject({ row: 'r2' })
    expect(chains.resolverOf('.sol').answeredByRow?.([])).toBeUndefined()
  })

  it('is the handle of the host\'s own row when its resolvers answered', async () => {
    const { registry } = chainsOver([ENS_ROW, row('.eth', 'r1')], {})
    expect(await registry.resolve('vitalik.eth')).toMatchObject({ row: 'r0' })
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

  it('answers a question that comes while an answer waits from that answer, and a stop for the short time a failed mount is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { chains, asked } = chainsOver([row('.sol', 'r1'), row('.zed', 'r2')], { r1: FOUND, r2: new ResolutionError('unavailable', 'down') })
    await chains.outcome('a.sol')
    await chains.outcome('a.sol')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1'])
    await chains.outcome('a.zed')
    await chains.outcome('a.zed')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1', 'r2'])
    vi.setSystemTime(Date.now() + FAILED_OUTCOME_TTL_MS + 1)
    await chains.outcome('a.zed')
    expect(asked.map((entry) => entry.handle)).toEqual(['r1', 'r2', 'r2'])
  })

  it('walks a name again once its answer is older than the time a resolution is kept', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    await chains.outcome('a.sol')
    vi.setSystemTime(Date.now() + OUTCOME_TTL_MS - 1)
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(1)
    vi.setSystemTime(Date.now() + 2)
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

  it('is used by a load in the page lane, which says whose room the asks take and never what the answer may be', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, [defineProtocol(SOL, { resolvers: [] })])
    await chains.outcome('a.sol')
    await registry.resolve('a.sol', undefined, undefined, { lane: 'page' })
    expect(asked).toHaveLength(1)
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
    for (let index = 0; index < MAX_KEPT_OUTCOMES + 1; index++) await chains.outcome(`n${String(index)}.sol`)
    asked.length = 0
    await registry.resolve('n0.sol')
    expect(asked).toHaveLength(1)
    await registry.resolve(`n${String(MAX_KEPT_OUTCOMES)}.sol`)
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

describe('a host under the suffix the protocols serve their addresses at', () => {
  const groups: ReadonlyArray<readonly NameChainEntry[]> = [
    [row('*', 'r2', { code: 'NAMES_0_3' })],
    [{ namespace: '*', kind: 'engine' }],
    [{ namespace: '*', kind: 'engine' }, row('*', 'r2')],
    [{ namespace: '.orivon', kind: 'engine' }, row('.orivon', 'r2', { code: 'NAMES_0_3' })]
  ]

  it.each(groups.map((rows, index) => [index, rows] as const))('is content whatever the groups hold (case %i), and no name resolver is asked about it', async (_case, rows) => {
    const { chains, asked } = chainsOver(rows, { r2: ADDRESSES })
    expect(await chains.outcome(`${CID}.ipfs.orivon`)).toEqual({ kind: 'content' })
    expect(await chains.outcome('ipfs.orivon')).toEqual({ kind: 'content' })
    expect(asked).toEqual([])
  })
})

describe('the host\'s own row when none of its resolvers can be asked', () => {
  const unavailable = (): Protocol => defineProtocol(ETH, { resolvers: [{ id: 'built-in', namespaces: ['.eth'], resolve: async () => ENS_RECORDS, available: () => false } as NameResolver] })

  it('ends the chain as "unavailable": the name goes neither to the row below nor to the engine', async () => {
    const { chains, asked } = chainsOver([ENS_ROW, row('.eth', 'r1'), { namespace: '.eth', kind: 'engine' }], { r1: FOUND }, undefined, [unavailable()])
    expect(await chains.outcome('a.eth')).toEqual({ kind: 'stop', reason: 'unavailable' })
    expect(asked).toEqual([])
  })

  it('is the same for the host\'s own resolvers asked alone', async () => {
    const { chains } = chainsOver([row('.sol', 'r1')], {}, undefined, [unavailable()])
    expect(await chains.outcome('a.eth')).toEqual({ kind: 'stop', reason: 'unavailable' })
  })
})

describe('the host as a front spells it', () => {
  it('is read as the name it holds when it carries a port, as the router reads it, and as the engine\'s when it is an address', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    expect(await chains.outcome('bob.sol:443')).toEqual({ kind: 'content' })
    expect(asked).toHaveLength(1)
    expect(await chains.outcome('93.184.216.34:443')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('[::1]:443')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('[2606:2800:220:1::1]')).toEqual({ kind: 'engine' })
    expect(await chains.outcome('::1')).toEqual({ kind: 'engine' })
  })

  it.each(['bob.sol:https', 'bob.sol:', 'bob.sol:123456', 'a:b:c.sol', '[bob.sol]', '[bad]', '[::1', 'a:b'])('is refused as an invalid name when it is %j: a colon never makes a host the engine\'s', async (host) => {
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    expect(await chains.outcome(host)).toEqual({ kind: 'stop', reason: 'invalid-name' })
    expect(asked).toEqual([])
  })

  it('is the engine\'s when no group names its domain and no group of `*` stands either, as the router sends every other name', async () => {
    const { chains, asked } = chainsOver([row('.sol', 'r1')], { r1: FOUND })
    expect(await chains.outcome('example.com')).toEqual({ kind: 'engine' })
    expect(asked).toEqual([])
    const star = chainsOver([row('.sol', 'r1'), row('*', 'r2')], { r2: FOUND })
    expect(await star.chains.outcome('example.com')).toEqual({ kind: 'content' })
  })

  it('asks no row of `*` about a name of the home or office network', async () => {
    const { chains, asked } = chainsOver([row('*', 'r2')], { r2: FOUND })
    for (const host of ['printer.local', 'wiki.corp', 'nas.home.arpa']) await chains.outcome(host)
    expect(asked).toEqual([])
  })
})

describe('what the host forgets of the walks it keeps', () => {
  const sol = (): readonly Protocol[] => [defineProtocol(SOL, { resolvers: [] })]

  it('is every name\'s on forget(), and one name\'s on forget(host), whatever the case or the port of the host', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, sol())
    await chains.outcome('a.sol')
    await chains.outcome('b.sol')
    chains.forget('A.SOL:443')
    await chains.outcome('b.sol')
    expect(asked).toHaveLength(2)
    await registry.resolve('b.sol')
    expect(asked).toHaveLength(2)
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(3)
    chains.forget()
    await registry.resolve('a.sol')
    expect(asked).toHaveLength(4)
    await chains.outcome('b.sol')
    expect(asked).toHaveLength(5)
  })

  it('is the answer of a walk that was under way: it is walked again for the questions waiting on it, and the walk it replaces keeps nothing', async () => {
    const { asker, asked, release } = gated([FOUND, ADDRESSES])
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1', { code: 'NAMES_0_3' })], asker as never), ROUTE)
    const waiting = chains.outcome('a.sol')
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    chains.forget('a.sol')
    release(0)
    await vi.waitFor(() => { expect(asked).toHaveLength(2) })
    release(1)
    expect(await waiting).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(asked).toHaveLength(2)
  })
})

describe('a walk the list changed under', () => {
  it('is walked again over the list as it is now, and the answer of the old list reaches nobody', async () => {
    const { asker, asked, release } = gated([FOUND, ADDRESSES])
    const names = createIntegrationNames([row('.sol', 'r1')], asker as never)
    const chains = createNameChains([], names, ROUTE)
    const waiting = chains.outcome('a.sol')
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    names.set([row('.sol', 'r2', { code: 'NAMES_0_3' })])
    release(0)
    await vi.waitFor(() => { expect(asked).toHaveLength(2) })
    release(1)
    expect(await waiting).toEqual({ kind: 'address', addresses: ['93.184.216.34'] })
    expect(asked).toEqual(['r1', 'r2'])
  })

  it('is a stop of "unavailable" when the list changes again under the second walk, never the answer of a list it is not', async () => {
    const { asker, asked, release } = gated([FOUND, FOUND, ADDRESSES])
    const names = createIntegrationNames([row('.sol', 'r1')], asker as never)
    const chains = createNameChains([], names, ROUTE)
    const waiting = chains.outcome('a.sol')
    await vi.waitFor(() => { expect(asked).toHaveLength(1) })
    names.set([row('.sol', 'r2')])
    release(0)
    await vi.waitFor(() => { expect(asked).toHaveLength(2) })
    names.set([row('.sol', 'r3', { code: 'NAMES_0_3' })])
    release(1)
    expect(await waiting).toEqual({ kind: 'stop', reason: 'unavailable' })
  })
})

describe('a walk no question waits for any more', () => {
  /** A resolver that never answers by itself: it fails only when the call it was handed is aborted. */
  function stalling (): { readonly asker: { readonly ask: (call: { readonly provider: string }, signal?: AbortSignal) => Promise<unknown> }, readonly signals: AbortSignal[] } {
    const signals: AbortSignal[] = []
    const asker = {
      ask: async (_call: { readonly provider: string }, signal?: AbortSignal): Promise<unknown> => await new Promise((_resolve, reject) => {
        if (signal !== undefined) signals.push(signal)
        signal?.addEventListener('abort', () => { reject(signal.reason) })
      })
    }
    return { asker, signals }
  }

  it('is stopped, and so is the call of the resolver it was asking, when the only question that waited for it is cancelled', async () => {
    const { asker, signals } = stalling()
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const cancel = new AbortController()
    const waiting = chains.outcome('a.sol', cancel.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(1) })
    expect(signals[0]?.aborted).toBe(false)
    cancel.abort(new Error('closed'))
    await expect(waiting).rejects.toThrow('closed')
    expect(signals[0]?.aborted).toBe(true)
  })

  it('goes on while another question waits for it, and is stopped when the last of them is cancelled', async () => {
    const { asker, signals } = stalling()
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const first = new AbortController()
    const second = new AbortController()
    const one = chains.outcome('a.sol', first.signal)
    const two = chains.outcome('a.sol', second.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(1) })
    first.abort(new Error('first closed'))
    await expect(one).rejects.toThrow('first closed')
    expect(signals[0]?.aborted).toBe(false)
    second.abort(new Error('second closed'))
    await expect(two).rejects.toThrow('second closed')
    expect(signals[0]?.aborted).toBe(true)
    expect(signals).toHaveLength(1)
  })

  it('goes on for a question that asked without a way to cancel', async () => {
    const { asker, signals } = stalling()
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const cancel = new AbortController()
    const patient = chains.outcome('a.sol')
    const leaving = chains.outcome('a.sol', cancel.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(1) })
    cancel.abort(new Error('closed'))
    await expect(leaving).rejects.toThrow('closed')
    expect(signals[0]?.aborted).toBe(false)
    patient.catch(() => {})
  })

  it('leaves no answer behind, and the next question for the name walks it afresh', async () => {
    const { asker, signals } = stalling()
    const chains = createNameChains([], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const cancel = new AbortController()
    const cancelled = chains.outcome('a.sol', cancel.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(1) })
    cancel.abort(new Error('closed'))
    await expect(cancelled).rejects.toThrow('closed')
    const again = new AbortController()
    const next = chains.outcome('a.sol', again.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(2) })
    expect(signals[1]?.aborted).toBe(false)
    again.abort(new Error('closed again'))
    await expect(next).rejects.toThrow('closed again')
  })

  it('leaves no stop for the mount that follows when it was stopped half way', async () => {
    const calls: boolean[] = []
    const asker = {
      ask: async (_call: unknown, signal?: AbortSignal): Promise<unknown> => {
        calls.push(signal?.aborted === true)
        if (calls.length > 1) return FOUND
        return await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
      }
    }
    const chains = createNameChains([defineProtocol(SOL, { resolvers: [] })], createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const registry = new ProtocolRegistry(chains.protocols)
    const cancel = new AbortController()
    const cancelled = chains.outcome('a.sol', cancel.signal)
    await vi.waitFor(() => { expect(calls).toHaveLength(1) })
    cancel.abort(new Error('closed'))
    await expect(cancelled).rejects.toThrow('closed')
    await registry.resolve('a.sol')
    expect(calls).toEqual([false, false])
  })

  it('is stopped by the cancel of the questions it was made again for, when the list changed under it', async () => {
    const signals: AbortSignal[] = []
    const releases: Array<() => void> = []
    const asker = {
      ask: async (_call: unknown, signal?: AbortSignal): Promise<unknown> => {
        if (signal !== undefined) signals.push(signal)
        if (signals.length === 1) await new Promise<void>((resolve) => { releases.push(resolve) })
        else await new Promise((_resolve, reject) => { signal?.addEventListener('abort', () => { reject(signal.reason) }) })
        return FOUND
      }
    }
    const names = createIntegrationNames([row('.sol', 'r1')], asker as never)
    const chains = createNameChains([], names, ROUTE)
    const cancel = new AbortController()
    const waiting = chains.outcome('a.sol', cancel.signal)
    await vi.waitFor(() => { expect(signals).toHaveLength(1) })
    names.set([row('.sol', 'r2')])
    releases[0]?.()
    await vi.waitFor(() => { expect(signals).toHaveLength(2) })
    expect(signals[1]?.aborted).toBe(false)
    cancel.abort(new Error('closed'))
    await expect(waiting).rejects.toThrow('closed')
    expect(signals[1]?.aborted).toBe(true)
  })
})

describe('the answers kept for the questions and the mount that follow', () => {
  const sol = (): readonly Protocol[] => [defineProtocol(SOL, { resolvers: [] })]

  it('answer a question about a name a mount resolved, without asking a row', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, sol())
    await registry.resolve('a.sol')
    expect(await chains.outcome('a.sol')).toEqual({ kind: 'content' })
    expect(asked).toHaveLength(1)
  })

  it('answer every later question about a name, after the mount took the walk of the first', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, sol())
    await chains.outcome('a.sol')
    await registry.resolve('a.sol')
    await chains.outcome('a.sol')
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(1)
  })

  it('are not written by a load that asks for something else than the records of a plain load', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, sol())
    await registry.resolve('a.sol', undefined, undefined, { ccipRead: false } as never)
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(2)
  })

  it('are written by a load in the page lane, as by any plain load', async () => {
    const { chains, asked, registry } = chainsOver([row('.sol', 'r1')], { r1: FOUND }, undefined, sol())
    await registry.resolve('a.sol', undefined, undefined, { lane: 'page' })
    await chains.outcome('a.sol')
    expect(asked).toHaveLength(1)
  })

  it('give the mount that takes the walk of a question the line the walk last said, as if the mount had walked', async () => {
    const asker = { ask: async (call: { readonly report?: (detail: string, fraction?: number) => void }) => { call.report?.('Reading the records at block 6', 0.2); call.report?.('Reading the records at block 7', 0.5); return FOUND } }
    const chains = createNameChains(sol(), createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    await chains.outcome('a.sol')
    const resolver = chains.protocols[0]?.resolvers.find((candidate) => candidate.namespaces.includes('.sol'))
    const said: Array<readonly [string, number | undefined]> = []
    await resolver?.resolve('a.sol', undefined, (detail, fraction) => { said.push([detail, fraction]) })
    expect(said).toEqual([['Reading the records at block 7', 0.5]])
  })

  it('hand a mount that walks for itself the lines of its own walk, and none of an older one', async () => {
    const asker = { ask: async (call: { readonly report?: (detail: string, fraction?: number) => void }) => { call.report?.('looking', 0.5); return FOUND } }
    const chains = createNameChains(sol(), createIntegrationNames([row('.sol', 'r1')], asker as never), ROUTE)
    const resolver = chains.protocols[0]?.resolvers.find((candidate) => candidate.namespaces.includes('.sol'))
    const said: string[] = []
    await resolver?.resolve('a.sol', undefined, (detail) => { said.push(detail) })
    expect(said).toEqual(['looking'])
  })
})

/** A fake asker whose n-th call waits for `release(n)` and answers `answers[n]`; `asked` lists the handle of each call. */
function gated (answers: readonly unknown[]): { readonly asker: { readonly ask: (call: { readonly provider: string }) => Promise<unknown> }, readonly asked: string[], readonly release: (at: number) => void } {
  const gates = answers.map(() => {
    let open: () => void = () => {}
    const wait = new Promise<void>((resolve) => { open = resolve })
    return { wait, open }
  })
  const asked: string[] = []
  const asker = { ask: async (call: { readonly provider: string }): Promise<unknown> => { const at = asked.length; asked.push(call.provider); await gates[at]?.wait; return answers[at] } }
  return { asker, asked, release: (at) => { gates[at]?.open() } }
}
