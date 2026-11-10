import { describe, expect, it, vi } from 'vitest'
import { ENS } from '../../ens/descriptor.js'
import { OFFCHAIN_NOT_FOLLOWED } from '../../ens/offchain-words.js'
import { defineProtocol } from '../../protocol.js'
import { ProtocolRegistry } from '../../registry.js'
import { ResolutionError } from '../../resolution/records.js'
import type { NameResolver } from '../../resolution/providers.js'
import { afterBuiltIn, createIntegrationNames, withIntegrationNames } from '../integration-names.js'
import { nameRecords } from '../name-records.js'
import { reportingEthWait } from '../eth-wait.js'
import type { HostRequest } from '../protocol.js'

type Asked = readonly [name: string, options: unknown]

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

  it('the installed resolver that is asked when the built-in ones found nothing', async () => {
    const builtInAsked: Asked[] = []
    const installedAsked: Asked[] = []
    const builtIn = resolverSeeing(builtInAsked, () => { throw new ResolutionError('not-found', 'no such name') })
    const installed = resolverSeeing(installedAsked)
    await afterBuiltIn([builtIn], installed).resolve('site.eth', undefined, undefined, { ccipRead: false })
    expect(builtInAsked).toEqual([['site.eth', { ccipRead: false }]])
    expect(installedAsked).toEqual([['site.eth', { ccipRead: false }]])
  })

  it('the built-in resolver that an installed resolver comes after', async () => {
    const asked: Asked[] = []
    const protocol = defineProtocol(ENS, { resolvers: [resolverSeeing(asked, () => { throw new ResolutionError('unavailable', OFFCHAIN_NOT_FOLLOWED) })] })
    const names = createIntegrationNames([{ namespace: '.eth', handle: 'r2', name: 'Other eth names', reaches: false }], { ask: async () => { throw new Error('an installed resolver is never asked after a refusal') } })
    const registry = new ProtocolRegistry(withIntegrationNames([protocol], names, { tunnelled: false, allowLoopback: false, budgetMs: () => 5_000 }))
    const reply = await nameRecords(asNameRecords(request({ ccipRead: false })), registry)
    expect(asked).toEqual([['site.eth', { ccipRead: false }]])
    expect(reply).toEqual({ ok: false, failure: 'unavailable', reason: OFFCHAIN_NOT_FOLLOWED })
  })
})
