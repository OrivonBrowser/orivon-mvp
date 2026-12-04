// `.og`, the protocol the Ethereum light client alone proves names for: its fixture names, its resolver, and the one that says why it cannot answer.

import { describe, expect, it } from 'vitest'
import { ChainError } from '../../og/chain.js'
import bundledCensus from '../../og/census.json'
import { VECTORS } from '../../og/tests/vectors.js'
import { fakeProvider, worldOf } from '../../og/tests/world.js'
import type { World } from '../../og/tests/world.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import { createFixtureResolver, createFixtureSeam } from '../fixture-resolver.js'
import type { HostConfig } from '../protocol.js'
import { fixtureSeamOf, offResolver, ogProtocol } from '../protocols.js'
import type { HostDeps } from '../service.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function config (fixtures?: Record<string, string>): HostConfig {
  return { ...(fixtures === undefined ? {} : { fixtures }) } as unknown as HostConfig
}

function deps (fixturesAllowed: boolean): HostDeps {
  return { fixturesAllowed, post: () => {} } as unknown as HostDeps
}

const provider = { request: async (): Promise<unknown> => { throw new Error('the provider is not asked in this test') } }

describe('the `.og` protocol', () => {
  it('answers its own namespace only, under the id and title of its resolver', () => {
    const protocol = ogProtocol(deps(false), { provider })
    expect(protocol.descriptor.id).toBe('og')
    expect(protocol.resolvers.map((r) => [r.id, r.title, ...r.namespaces])).toEqual([['og', 'Linagee', '.og']])
  })

  it('answers every name with the reason when the light client is off', async () => {
    const protocol = ogProtocol(deps(false), { off: 'the light client is off, so no .eth or .og name can be verified' })
    const failure = await new ProtocolRegistry([protocol]).resolve('linagee.og').catch((error: unknown) => error)
    expect(failure).toBeInstanceOf(ResolutionError)
    expect((failure as ResolutionError).failure).toBe('unavailable')
    expect((failure as ResolutionError).message).toContain('no .eth or .og name can be verified')
    expect(protocol.resolvers.map((r) => [r.id, ...r.namespaces])).toEqual([['og', '.og']])
  })

  it('holds no resolver of a test build\'s fixture names: they are a seam ahead of the rows of a group, not a resolver of the protocol', () => {
    const protocol = ogProtocol(deps(true), { off: 'off' })
    expect(protocol.resolvers.map((r) => [r.id, ...r.namespaces])).toEqual([['og', '.og']])
  })
})

describe('a `.og` name whose history the light client cannot prove', () => {
  const PASSING = VECTORS.find((one) => one.id === 'unwrapped-passes') as (typeof VECTORS)[number]
  const HEAD = bundledCensus.block + 60_000
  const RING = 8_191
  const records = { kind: 'ipfs', cid: CID }

  /** Written well after the bundled census and long before the newest blocks, so the light client's ring no longer holds it. */
  const written = (): World => worldOf(PASSING, { spread: 300, head: HEAD, first: bundledCensus.block + 2_000 })
  /** A light client that proves only the newest blocks, and says so in the words Helios uses for an older one. */
  const lightClient = (world: World): ReturnType<typeof fakeProvider> => fakeProvider(world, {
    faults: {
      logs: (filter) => filter.fromBlock < world.head - RING ? new ChainError('invalid', `block ${String(filter.fromBlock)} is outside EIP-2935 ring buffer range`) : undefined,
      transactionAt: (block) => block < world.head - RING ? new ChainError('invalid', `block ${String(block)} is outside EIP-2935 ring buffer range`) : undefined
    }
  })
  const resolveOn = async (provider: ReturnType<typeof fakeProvider>, servers?: ReturnType<typeof fakeProvider>): Promise<unknown> => {
    const protocol = ogProtocol(deps(false), { provider, ...(servers === undefined ? {} : { servers }) })
    return (await new ProtocolRegistry([protocol]).resolve(`${PASSING.label}.og`)).records.map((record) => record.pointer)
  }

  it('is answered from the servers `ogProtocol` is given, which the light client\'s own reads never reach', async () => {
    const world = written()
    const proven = lightClient(world)
    const servers = fakeProvider(world, { maxSpan: 10_000 })
    expect(await resolveOn(proven, servers)).toEqual([records])
    expect(servers.asked.logs.length).toBeGreaterThan(0)
    expect(servers.asked.calls).toEqual([])
    expect(servers.asked.storage).toEqual([])
    expect(proven.asked.calls.length).toBeGreaterThan(0)
    for (const filter of proven.asked.logs) expect(filter.fromBlock).toBeGreaterThanOrEqual(HEAD - RING)
  })

  it('is refused in words when `ogProtocol` is given no servers, since nothing else can read the old stretch', async () => {
    await expect(resolveOn(lightClient(written()))).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('is answered as it always was, from the provider alone, when the provider serves the whole range', async () => {
    const world = written()
    const provider = fakeProvider(world)
    expect(await resolveOn(provider)).toEqual([records])
    expect(provider.asked.logs.some((filter) => filter.fromBlock < HEAD - RING)).toBe(true)
  })
})

describe('the resolver that says why a name cannot be proved', () => {
  it('answers `.eth` as `ens` unless it is given another protocol', async () => {
    expect(offResolver('why')).toMatchObject({ id: 'ens', title: 'ENS', namespaces: ['.eth'] })
    const { OG } = await import('../../og/descriptor.js')
    expect(offResolver('why', OG)).toMatchObject({ id: 'og', title: 'Linagee', namespaces: ['.og'] })
  })
})

describe('the fixture seam of a test build', () => {
  const names = { 'a.eth': `ipfs://${CID}`, 'b.og': `ipfs://${CID}`, 'c.sol': 'ipns://k51qzi5uqu5dgtwmsgn9hnlo4oj2zkg6dealewvsaq9h9gwd454si59i0vpl0s' }

  it('holds the names of its map whatever their namespace, and answers each as a fixture', async () => {
    const seam = fixtureSeamOf(config(names), deps(true))
    expect(['a.eth', 'b.og', 'c.sol', 'd.eth'].map((name) => seam?.holds(name))).toEqual([true, true, true, false])
    expect((await seam?.resolve('c.sol'))?.[0]).toMatchObject({ provenance: { via: 'fixture' }, pointer: { kind: 'ipns-key' } })
    await expect(seam?.resolve('d.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('does not exist in a build that does not allow fixtures, whatever the config maps', () => {
    expect(fixtureSeamOf(config(names), deps(false))).toBeUndefined()
    expect(fixtureSeamOf(config(), deps(true))).toBeUndefined()
  })

  it('refuses a name no group can be asked about, so a typo fails loudly', () => {
    expect(() => createFixtureSeam({ 'a.eth': `ipfs://${CID}`, localhost: `ipfs://${CID}` })).toThrow(/localhost/)
    expect(() => createFixtureSeam({ '203.0.113.5': `ipfs://${CID}` })).toThrow(/203\.0\.113\.5/)
    expect(() => createFixtureSeam({ 'A.ETH': `ipfs://${CID}` })).toThrow(/A\.ETH/)
  })

  it('is held as the resolver of one namespace by a registry stood up without the host\'s chains', async () => {
    const eth = createFixtureResolver(names, '.eth')
    const og = createFixtureResolver(names, '.og')
    expect(eth.namespaces).toEqual(['.eth'])
    expect(og.namespaces).toEqual(['.og'])
    expect((await og.resolve('b.og'))[0]?.provenance).toEqual({ via: 'fixture' })
    await expect(og.resolve('a.eth')).rejects.toMatchObject({ failure: 'unavailable' })
    await expect(eth.resolve('b.og')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('refuses a value that points at nothing it can load', () => {
    expect(() => createFixtureResolver({ 'a.og': 'https://example.com' }, '.og')).toThrow(/a\.og/)
  })
})
