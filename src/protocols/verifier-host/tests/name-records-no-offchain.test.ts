import { describe, expect, it, vi } from 'vitest'
import { ENS } from '../../tests/ens-descriptor.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../resolution/offchain-words.js'
import { defineProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { createIntegrationNames } from '../integration-names.js'
import { createNameChains } from '../name-chains.js'
import { nameRecords } from '../name-records.js'
import { reportingEthWait } from '../eth-wait.js'
import type { HostRequest } from '../protocol.js'

type Asked = readonly [name: string, options: unknown]

/** The rows of `.eth`: the host's own resolver (Orivon's ENS) and an installed one. */
const OWN = { namespace: '.eth', handle: 'r1', name: 'ENS', reaches: false, own: true } as const
const INSTALLED = { namespace: '.eth', handle: 'r2', name: 'Other eth names', reaches: false } as const
const ROUTE = { tunnelled: false, allowLoopback: false, budgetMs: () => 5_000, log: () => {} }

/** A resolver for `.eth` that records what it was asked and answers no record. */
function resolverSeeing (asked: Asked[], answer: () => never | [] = () => []): NameResolver {
  return {
    id: 'ens',
    namespaces: ['.eth'],
    resolve: async (name, _signal, _report, options) => {
      asked.push([name, options])
      return answer()
    }
  }
}

const registryOf = (...resolvers: NameResolver[]): ProtocolRegistry => new ProtocolRegistry([defineProtocol(ENS, { resolvers })])
const request = (extra: Record<string, unknown> = {}): HostRequest => ({ kind: 'name-records', name: 'site.eth', ...extra }) as HostRequest

const asNameRecords = (value: HostRequest): Extract<HostRequest, { kind: 'name-records' }> => value as Extract<HostRequest, { kind: 'name-records' }>

describe('a lookup of a name that follows no offchain gateway', () => {
  it('hands the resolver the option when the request carries ccipRead false, and nothing when it does not', async () => {
    const asked: Asked[] = []
    const registry = registryOf(resolverSeeing(asked))
    await nameRecords(asNameRecords(request({ ccipRead: false })), registry)
    await nameRecords(asNameRecords(request()), registry)
    expect(asked).toEqual([['site.eth', { ccipRead: false }], ['site.eth', undefined]])
  })

  it('refuses a ccipRead that is not exactly false, before any resolver is asked', async () => {
    const asked: Asked[] = []
    const registry = registryOf(resolverSeeing(asked))
    for (const bad of [true, 'false', 0, null, 'no', {}, []]) {
      expect(await nameRecords(asNameRecords(request({ ccipRead: bad })), registry), JSON.stringify(bad)).toMatchObject({ ok: false, failure: 'refused' })
    }
    expect(asked).toEqual([])
  })

  it('answers unavailable in the words of the refusal alone, whatever the resolvers said around them', async () => {
    const refusing: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async () => { throw new ResolutionError('unavailable', OFFCHAIN_NOT_FOLLOWED) } }
    const reply = await nameRecords(asNameRecords(request({ ccipRead: false })), registryOf(refusing))
    expect(reply).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
  })

  it('leaves the reason of any other failure as the resolution gave it', async () => {
    const down: NameResolver = { id: 'ens', namespaces: ['.eth'], resolve: async () => { throw new ResolutionError('unavailable', 'no Ethereum node is set to answer') } }
    const reply = await nameRecords(asNameRecords(request({ ccipRead: false })), registryOf(down))
    expect(reply).toMatchObject({ ok: false, failure: 'unavailable', reason: expect.stringContaining('no Ethereum node is set to answer') })
    expect((reply as { reason: string }).reason).not.toBe(OFFCHAIN_NOT_FOLLOWED)
  })
})

describe('the resolvers that wrap a resolver pass the option on', () => {
  it('the wait on Ethereum that is reported around a resolution', async () => {
    const asked: Asked[] = []
    const wrapped = reportingEthWait(resolverSeeing(asked), vi.fn())
    await wrapped.resolve('site.eth', undefined, undefined, { ccipRead: false })
    const quiet = reportingEthWait(resolverSeeing(asked), vi.fn(), () => false)
    await quiet.resolve('quiet.eth', undefined, undefined, { ccipRead: false })
    expect(asked).toEqual([['site.eth', { ccipRead: false }], ['quiet.eth', { ccipRead: false }]])
  })

  it('the host\'s own resolver, asked after an installed resolver found nothing', async () => {
    const asked: Asked[] = []
    const names = createIntegrationNames([INSTALLED, OWN], { ask: async () => ({ ownerDefault: null, records: [] }) })
    const registry = new ProtocolRegistry(createNameChains([defineProtocol(ENS, { resolvers: [resolverSeeing(asked)] })], names, ROUTE).protocols)
    await nameRecords(asNameRecords(request({ ccipRead: false })), registry)
    expect(asked).toEqual([['site.eth', { ccipRead: false }]])
  })

  it('the host\'s own resolver that an installed resolver comes after', async () => {
    const asked: Asked[] = []
    const protocol = defineProtocol(ENS, { resolvers: [resolverSeeing(asked, () => { throw new ResolutionError('unavailable', OFFCHAIN_NOT_FOLLOWED) })] })
    const names = createIntegrationNames([OWN, INSTALLED], { ask: async () => { throw new Error('an installed resolver is never asked after a refusal') } })
    const registry = new ProtocolRegistry(createNameChains([protocol], names, ROUTE).protocols)
    const reply = await nameRecords(asNameRecords(request({ ccipRead: false })), registry)
    expect(asked).toEqual([['site.eth', { ccipRead: false }]])
    expect(reply).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
  })
})
