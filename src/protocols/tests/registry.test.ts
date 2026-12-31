import { describe, expect, it } from 'vitest'
import { AtServerAddress, ResolutionError } from '../resolution/records.js'
import type { NameRecord } from '../resolution/records.js'
import type { NameResolver, Namespace } from '../resolution/providers.js'
import { PLAIN_ORIGIN } from '../address.js'
import { defineProtocol } from '../protocol.js'
import { ProtocolRegistry } from '../registry.js'
import { GATEWAYS_ROW_ID, NODE_ROW_ID, asIpfsRow } from '../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { ipfsContent } from '../resolution/tests/content-pointers.test-helpers.js'

const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'

function record (cid = CID): NameRecord {
  return { type: 'contenthash', pointer: ipfsContent(cid), provenance: { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } }
}

function resolver (id: string, namespaces: Namespace[], answer: () => Promise<NameRecord[]>, canonicalName?: (name: string) => string): NameResolver & { calls: string[] } {
  const calls: string[] = []
  return {
    id,
    namespaces,
    calls,
    ...(canonicalName === undefined ? {} : { canonicalName }),
    async resolve (name) {
      calls.push(name)
      return await answer()
    }
  }
}

/** One protocol declaring exactly the namespaces its resolvers answer, `.eth` when there are none. */
function registryOf (resolvers: NameResolver[]): ProtocolRegistry {
  const namespaces = [...new Set(resolvers.flatMap((r) => r.namespaces))]
  const topLevelDomains = namespaces.filter((n) => n.startsWith('.')).map((n) => n.slice(1))
  const schemes = namespaces.filter((n) => n.endsWith(':')).map((n) => n.slice(0, -1))
  const descriptor = namespaces.length === 0 ? { id: 'test', schemes: [], topLevelDomains: ['eth'] } : { id: 'test', schemes, topLevelDomains }
  return new ProtocolRegistry([defineProtocol(descriptor, { resolvers })])
}

describe('ProtocolRegistry.handles', () => {
  it('is true only for a name in a namespace some resolver declares', () => {
    const registry = registryOf([resolver('ens', ['.eth'], async () => [record()])])
    expect(registry.handles('vitalik.eth')).toBe(true)
    expect(registry.handles('example.com')).toBe(false)
    expect(registry.handles('eth')).toBe(false)
  })
})

describe('ProtocolRegistry.resolve', () => {
  it('asks the resolvers for that namespace in the order given, and returns the first answer', async () => {
    const first = resolver('first', ['.eth'], async () => [record('first')])
    const second = resolver('second', ['.eth'], async () => [record('second')])
    const registry = registryOf([first, second])
    const resolved = await registry.resolve('vitalik.eth')
    expect(resolved.resolver).toBe('first')
    expect(resolved.records).toEqual([record('first')])
    expect(second.calls).toEqual([])
  })

  it('falls back to the next resolver when one fails, and says which answered', async () => {
    const failing = resolver('failing', ['.eth'], async () => { throw new ResolutionError('unavailable', 'rpc down') })
    const second = resolver('second', ['.eth'], async () => [record()])
    const resolved = await registryOf([failing, second]).resolve('vitalik.eth')
    expect(resolved.resolver).toBe('second')
    expect(failing.calls).toEqual(['vitalik.eth'])
  })

  it('asks no other resolver once one says the name is at a server, and says so to who asked', async () => {
    const first = resolver('first', ['.eth'], async () => { throw new AtServerAddress('vitalik.eth') })
    const second = resolver('second', ['.eth'], async () => [record()])
    await expect(registryOf([first, second]).resolve('vitalik.eth')).rejects.toBeInstanceOf(AtServerAddress)
    expect(second.calls).toEqual([])
  })

  it('never asks a resolver for a namespace it does not declare', async () => {
    const dns = resolver('other', ['.crypto'], async () => [record()])
    const ens = resolver('ens', ['.eth'], async () => [record()])
    await registryOf([dns, ens]).resolve('vitalik.eth')
    expect(dns.calls).toEqual([])
  })

  it('refuses a name no resolver handles, as not found', async () => {
    await expect(registryOf([]).resolve('example.com')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('when every resolver fails, reports the most specific failure and every reason', async () => {
    const down = resolver('a', ['.eth'], async () => { throw new ResolutionError('unavailable', 'rpc down') })
    const syncing = resolver('b', ['.eth'], async () => { throw new ResolutionError('not-synced', 'light client syncing') })
    const error = await registryOf([down, syncing]).resolve('vitalik.eth').catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ResolutionError)
    expect((error as ResolutionError).failure).toBe('not-synced')
    expect((error as ResolutionError).message).toContain('a: rpc down')
    expect((error as ResolutionError).message).toContain('b: light client syncing')
  })

  it('treats an error that is not a ResolutionError as unavailable, never as a result', async () => {
    const broken = resolver('broken', ['.eth'], async () => { throw new TypeError('bug') })
    await expect(registryOf([broken]).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unavailable' })
  })

  it('treats an empty record list as not found, and falls back past it', async () => {
    const empty = resolver('empty', ['.eth'], async () => [])
    const second = resolver('second', ['.eth'], async () => [record()])
    expect((await registryOf([empty, second]).resolve('vitalik.eth')).resolver).toBe('second')
    await expect(registryOf([empty]).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'not-found' })
  })

  it('passes the name on lowercased', async () => {
    const ens = resolver('ens', ['.eth'], async () => [record()])
    await registryOf([ens]).resolve('Vitalik.ETH')
    expect(ens.calls).toEqual(['vitalik.eth'])
  })

  it('refuses a host with a trailing dot, which the resolver rules never route to the verifier', async () => {
    const ens = resolver('ens', ['.eth'], async () => [record()])
    await expect(registryOf([ens]).resolve('vitalik.eth.')).rejects.toMatchObject({ failure: 'not-found' })
    expect(ens.calls).toEqual([])
  })
})

describe('a source fault through the registry', () => {
  it('is kept by a resolver that threw one, the shape of a failed light-client proof', async () => {
    const proof = resolver('ens', ['.eth'], () => Promise.reject(new ResolutionError('unverifiable', 'the source sent a bad proof', true)))
    await expect(registryOf([proof]).resolve('vitalik.eth')).rejects.toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  const failing = (id: string, error: ResolutionError): NameResolver => resolver(id, ['.eth'], () => Promise.reject(error))

  it('is dropped when another unverifiable attempt did not report one', async () => {
    const error = await registryOf([failing('a', new ResolutionError('unverifiable', 'lie', true)), failing('b', new ResolutionError('unverifiable', 'tampered', false))]).resolve('vitalik.eth').catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: false })
  })

  it('is kept over a failure to reach a source, which is the less specific one', async () => {
    const error = await registryOf([failing('down', new ResolutionError('unavailable', 'unreachable')), failing('lying', new ResolutionError('unverifiable', 'lie', true))]).resolve('vitalik.eth').catch((e: unknown) => e)
    expect(error).toMatchObject({ failure: 'unverifiable', sourceFault: true })
  })

  it('is never set on a failure other than unverifiable', async () => {
    const down = await registryOf([failing('down', new ResolutionError('unavailable', 'unreachable', true))]).resolve('vitalik.eth').catch((e: unknown) => e)
    expect(down).toMatchObject({ failure: 'unavailable', sourceFault: false })
    const mixed = await registryOf([failing('down', new ResolutionError('unavailable', 'unreachable', true)), failing('gone', new ResolutionError('not-found', 'nothing'))]).resolve('vitalik.eth').catch((e: unknown) => e)
    expect(mixed).toMatchObject({ sourceFault: false })
  })
})

describe('ProtocolRegistry, for an address scheme', () => {
  it('routes <label>.<scheme>.orivon to that scheme\'s resolvers, with the name decoded from the label', async () => {
    const ipns = resolver('ipns', ['ipns:'], async () => [record()])
    const registry = registryOf([ipns])
    const resolved = await registry.resolve('en-wikipedia--on--ipfs-org.ipns.orivon')
    expect(resolved).toMatchObject({ name: 'en.wikipedia-on-ipfs.org', resolver: 'ipns' })
    expect(registry.handles('x.ipns.orivon')).toBe(true)
    expect(registry.handles('x.ipfs.orivon')).toBe(false)
  })

  it('tries resolvers in the order their protocols were given', async () => {
    const first = resolver('first', ['ipfs:'], async () => { throw new ResolutionError('unavailable', 'down') })
    const second = resolver('second', ['ipfs:'], async () => [record()])
    const registry = new ProtocolRegistry([
      defineProtocol({ id: 'a', schemes: ['ipfs'], topLevelDomains: [] }, { resolvers: [first] }),
      defineProtocol({ id: 'b', schemes: ['ipfs'], topLevelDomains: [] }, { resolvers: [second] })
    ])
    expect((await registry.resolve(`${CID}.ipfs.orivon`)).resolver).toBe('second')
  })

  it('canonicalises a written name through the first resolver that can, and lowercases otherwise', () => {
    const plain = resolver('plain', ['foo:'], async () => [])
    const upper = resolver('upper', ['foo:'], async () => [], (name) => name.toUpperCase())
    expect(registryOf([plain, upper]).canonicalName('foo', 'Abc')).toBe('ABC')
    expect(registryOf([plain]).canonicalName('foo', 'Abc')).toBe('abc')
    expect(() => registryOf([plain]).canonicalName('bar', 'abc')).toThrow(ResolutionError)
  })
})

describe('ProtocolRegistry.shownSchemeOfRow', () => {
  const gatherer = { id: 'g', supports: () => true, mount: async () => { throw new Error('not used') } }
  /** The row of the Swarm package: an installed-style row, named by the registry's id for it. */
  const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
  const registry = new ProtocolRegistry([
    defineProtocol({ id: 'ipfs', schemes: ['ipfs'], topLevelDomains: [] }, { sources: [{ row: NODE_ROW_ID, gatherer, ...asIpfsRow(NODE_ROW_ID) }] }),
    defineProtocol({ id: 'web', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: 'https', gatherer }, { row: 'http', gatherer }] }),
    defineProtocol({ id: 'rows', schemes: ['bzz'], topLevelDomains: [] }, { sources: [{ row: SWARM_ROW, gatherer, scheme: 'bzzx', installed: { type: 'bzz', name: 'Swarm node' } }] })
  ])

  it('is the scheme the source of the row names, whatever the row is called', () => {
    expect(registry.shownSchemeOfRow(NODE_ROW_ID)).toBe('ipfs')
    expect(registry.shownSchemeOfRow(SWARM_ROW)).toBe('bzzx')
  })

  it('is the plain origin for a source that names none', () => {
    expect(registry.shownSchemeOfRow('https')).toBe(PLAIN_ORIGIN)
    expect(registry.shownSchemeOfRow('http')).toBe(PLAIN_ORIGIN)
  })

  it('is undefined for a row no source loads through', () => {
    expect(registry.shownSchemeOfRow(GATEWAYS_ROW_ID)).toBeUndefined()
    expect(registry.shownSchemeOfRow('nothing')).toBeUndefined()
  })
})
