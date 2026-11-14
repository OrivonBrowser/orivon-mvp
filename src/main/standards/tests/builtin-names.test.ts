import { describe, expect, it, vi } from 'vitest'
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { ENS } from '../../../protocols/ens/descriptor.js'
import { defineProtocol } from '../../../protocols/protocol.js'
import { ProtocolRegistry } from '../../../protocols/registry.js'
import { createFixtureResolver } from '../../../protocols/verifier-host/fixture-resolver.js'
import { nameRecords } from '../../../protocols/verifier-host/name-records.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { runConformance } from '../../../standards/conformance.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { topLevel } from '../../../standards/call-context.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { createCryptoAccessProvider, CRYPTO_ACCESS_PROVIDER_ID } from '../builtin-providers/crypto-access.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEnsNamesProvider, ENS_PROVIDER_ID } from '../builtin-providers/names.js'
import { NameChangeStats } from '../../names/name-change-stats.js'
import { createNameRecords } from '../../names/name-records.js'
import type { SetRecordCall } from '../../names/name-records.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const SITE = 'https://bisq.eth'
const NOW = 1_000_000
const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi'
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: new AbortController().signal }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
const registry = createStandardRegistry(OFFICIAL_MODULES)
const module = registry.lookup('NAMES_0_1') as StandardModule

const answer = { ok: true as const, ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` }, records: [{ type: 'https' as const, value: 'https://example.com/app' }], provenance: { by: 'Helios', proven: true, block: 21 } }

type NameRecordsReply = HostReplies['name-records']

function verifierOf (reply: NameRecordsReply | (() => Promise<NameRecordsReply>) = answer): BuiltinVerifier & { readonly verifierNameRecords: ReturnType<typeof vi.fn> } {
  const unused = (): never => { throw new Error('unexpected request') }
  const names = vi.fn(async () => typeof reply === 'function' ? await reply() : reply)
  return { verifierEthRpc: unused, verifierNameRecords: names, verifierIpfsGet: unused, verifierIpfsAdd: unused, verifierIpfsPin: unused, verifierIpfsPins: unused, verifierSwarmGet: unused } as never
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('NAMES_0_1 over the ENS resolver', () => {
  it('serves .eth names and nothing else, as a provider the person can order like any other', () => {
    const provider = createEnsNamesProvider(verifierOf(), env)
    expect(provider).toMatchObject({ id: ENS_PROVIDER_ID, codes: ['NAMES_0_1', 'NAMES_0_2'], keys: ['.eth'] })
  })

  it('asks the host for the name in the space of the caller, and answers the module\'s shape', async () => {
    const verifier = verifierOf()
    const value = await createEnsNamesProvider(verifier, env).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx)
    expect(value).toEqual({ ownerDefault: answer.ownerDefault, records: answer.records, provenance: answer.provenance })
    expect(registry.checkResult('NAMES_0_1', 'resolve', value).ok).toBe(true)
    expect(verifier.verifierNameRecords).toHaveBeenCalledWith(SITE, 'bisq.eth', 20_000, ctx.signal, undefined)
  })

  it('hands the page the module\'s fields and no other, and leaves out a block nobody gave', async () => {
    const noisy = { ...answer, ownerDefault: { ...answer.ownerDefault, extra: 1 }, records: [{ ...answer.records[0]!, extra: 2 }], provenance: { by: 'fixture', proven: false, extra: 3 } } as unknown as NameRecordsReply
    const value = await createEnsNamesProvider(verifierOf(noisy), env).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx)
    expect(value).toEqual({ ownerDefault: answer.ownerDefault, records: answer.records, provenance: { by: 'fixture', proven: false } })
    expect(Object.keys((value as { provenance: object }).provenance)).toEqual(['by', 'proven'])
  })

  it('answers the contract a name serves through web3:// to NAMES_0_2 and NAMES_0_3 callers only, since NAMES_0_1 has no such record type', async () => {
    const web3 = { type: 'web3' as const, value: `web3://0x${'ab'.repeat(20)}` }
    const withContract = { ...answer, records: [answer.records[0]!, web3] }
    const provider = createEnsNamesProvider(verifierOf(withContract), env)
    const second = await provider.call('NAMES_0_2', 'resolve', ['bisq.eth'], ctx)
    expect(second).toEqual({ ownerDefault: answer.ownerDefault, records: [answer.records[0], web3], provenance: answer.provenance })
    expect(registry.checkResult('NAMES_0_2', 'resolve', second).ok).toBe(true)
    const first = await provider.call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx)
    expect(first).toEqual({ ownerDefault: answer.ownerDefault, records: answer.records, provenance: answer.provenance })
    expect(registry.checkResult('NAMES_0_1', 'resolve', first).ok).toBe(true)
  })

  it('answers a name with no default and no record as an answer, not as a failure', async () => {
    const none: NameRecordsReply = { ok: true, ownerDefault: null, records: [], provenance: { by: 'Orivon', proven: false } }
    const value = await createEnsNamesProvider(verifierOf(none), env).call('NAMES_0_1', 'resolve', ['nothing.eth'], ctx)
    expect(value).toEqual({ ownerDefault: null, records: [], provenance: { by: 'Orivon', proven: false } })
    expect(registry.checkResult('NAMES_0_1', 'resolve', value).ok).toBe(true)
  })

  it('maps a refusal of the host to invalid, a size limit to limit, and a source that could not serve or lied to unavailable', async () => {
    const code = async (failureKind: 'refused' | 'unavailable' | 'unverifiable' | 'not-found' | 'limit'): Promise<string> =>
      await failure(createEnsNamesProvider(verifierOf({ ok: false, failure: failureKind, reason: 'why' }), env).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx))
    expect(await code('refused')).toBe('invalid')
    expect(await code('limit')).toBe('limit')
    for (const kind of ['unavailable', 'unverifiable', 'not-found'] as const) expect(await code(kind), kind).toBe('unavailable')
  })

  it('answers unavailable for any other function, and for a context the router did not hand out, without asking the host', async () => {
    const verifier = verifierOf()
    const provider = createEnsNamesProvider(verifier, env)
    expect(await failure(provider.call('NAMES_0_1', 'reverse', ['0x1'], ctx))).toBe('unavailable')
    expect(await failure(provider.call('NAMES_0_1', 'resolve', ['bisq.eth'], { ...ctx }))).toBe('unavailable')
    expect(verifier.verifierNameRecords).not.toHaveBeenCalled()
  })

  it('gives the host the time left of the context, never more', async () => {
    const verifier = verifierOf()
    await createEnsNamesProvider(verifier, { ...env, now: () => NOW + 15_000 }).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx)
    expect(verifier.verifierNameRecords).toHaveBeenCalledWith(SITE, 'bisq.eth', 5_000, ctx.signal, undefined)
  })

  it('asks as the site an integration came from, so the name follows that site\'s tunnel', async () => {
    const verifier = verifierOf()
    const integration = integrationPrincipal(SITE, 'decl') as string
    const asIntegration: BuiltinEnvironment = { ...env, partiesOf: (context) => context === ctx ? { caller: integration } : undefined }
    await createEnsNamesProvider(verifier, asIntegration).call('NAMES_0_1', 'resolve', ['bisq.eth'], ctx)
    expect(verifier.verifierNameRecords.mock.calls[0]?.[0]).toBe(SITE)
  })

  it('passes the official vectors of the module when the host is the real one', async () => {
    const host = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [createFixtureResolver({ 'vitalik.eth': `ipfs://${CID}` })] })])
    const verifier = { ...verifierOf(), verifierNameRecords: async (_origin: string, name: string, _ms: number, signal?: AbortSignal) => await nameRecords({ kind: 'name-records', name }, host, signal) } as BuiltinVerifier
    const provider = createEnsNamesProvider(verifier, env)
    const report = await runConformance(module, async (fn, args) => await provider.call('NAMES_0_1', fn, args, ctx))
    expect(report).toMatchObject({ ran: 1, passed: 1, failed: [] })
    const live = await runConformance(module, async (fn, args) => await provider.call('NAMES_0_1', fn, args, ctx), { includeLive: true })
    expect(live).toMatchObject({ ran: 2, passed: 2, failed: [] })
  })
})

describe('NAMES_0_2 over the ENS resolver', () => {
  const records = () => ({ setRecord: vi.fn(async (_call: SetRecordCall, _name: string, _type: string, _value: string) => ({ status: 'declined' as const })) })
  const SETTING = ['site.eth', 'contenthash', 'ipns://k51qzi5uqu5dlvj2baxnqndepeb86cbk3ng7n3i46uzyxzyqj2xjonzllnv0v8'] as const

  it('resolves as NAMES_0_1 does, through the host', async () => {
    const verifier = verifierOf()
    const value = await createEnsNamesProvider(verifier, env, records()).call('NAMES_0_2', 'resolve', ['bisq.eth'], ctx)
    expect(value).toEqual({ ownerDefault: answer.ownerDefault, records: answer.records, provenance: answer.provenance })
    expect(registry.checkResult('NAMES_0_2', 'resolve', value).ok).toBe(true)
  })

  it('hands setRecord the call: who asked, whose request the chain serves, the tab, the time left and when it ends', async () => {
    const changes = records()
    const tab: BuiltinEnvironment = { ...env, partiesOf: (context) => context === ctx ? { caller: SITE, sender: 7 } : undefined }
    expect(await createEnsNamesProvider(verifierOf(), tab, changes).call('NAMES_0_2', 'setRecord', [...SETTING], ctx)).toEqual({ status: 'declined' })
    expect(changes.setRecord).toHaveBeenCalledExactlyOnceWith({ caller: SITE, root: SITE, origin: SITE, sender: 7, depth: 1, deadlineAt: NOW + 20_000, signal: ctx.signal }, ...SETTING)
  })

  it('serves the site an integration came from: the change is that site\'s, and so is the tab and the route', async () => {
    const changes = records()
    const integration = integrationPrincipal(SITE, 'decl') as string
    const asIntegration: BuiltinEnvironment = { ...env, partiesOf: (context) => context === ctx ? { caller: integration, onBehalfOf: SITE, sender: 3 } : undefined }
    await createEnsNamesProvider(verifierOf(), asIntegration, changes).call('NAMES_0_2', 'setRecord', [...SETTING], ctx)
    expect(changes.setRecord.mock.calls[0]?.[0]).toMatchObject({ caller: integration, root: SITE, origin: SITE, sender: 3 })
  })

  it('answers unavailable for setRecord when nothing changes records, for NAMES_0_1, and for a context the router did not hand out', async () => {
    const changes = records()
    expect(await failure(createEnsNamesProvider(verifierOf(), env).call('NAMES_0_2', 'setRecord', [...SETTING], ctx))).toBe('unavailable')
    expect(await failure(createEnsNamesProvider(verifierOf(), env, changes).call('NAMES_0_1', 'setRecord', [...SETTING], ctx))).toBe('unavailable')
    expect(await failure(createEnsNamesProvider(verifierOf(), env, changes).call('NAMES_0_2', 'setRecord', [...SETTING], { ...ctx }))).toBe('unavailable')
    expect(changes.setRecord).not.toHaveBeenCalled()
  })

  it('does not change the record of a site routed through a tunnel: a read of the chain would leave from this computer\'s own address', async () => {
    const changes = records()
    const routed: BuiltinEnvironment = { ...env, routedApp: () => true }
    expect(await failure(createEnsNamesProvider(verifierOf(), routed, changes).call('NAMES_0_2', 'setRecord', [...SETTING], ctx))).toBe('unavailable')
    expect(changes.setRecord).not.toHaveBeenCalled()
  })

  it('passes the official vectors of the module with the real host and the real flow, which refuses what the vectors refuse before it asks anyone', async () => {
    const host = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [createFixtureResolver({ 'vitalik.eth': `ipfs://${CID}` })] })])
    const verifier = { ...verifierOf(), verifierNameRecords: async (_origin: string, name: string, _ms: number, signal?: AbortSignal) => await nameRecords({ kind: 'name-records', name }, host, signal) } as BuiltinVerifier
    const unused = async (): Promise<never> => { throw new Error('nothing may be asked of anyone') }
    const changes = createNameRecords({ callInternal: unused, provenRead: unused, forget: unused, book: () => undefined, published: unused, stats: new NameChangeStats(), now: () => NOW, wait: unused })
    const provider = createEnsNamesProvider(verifier, env, changes)
    const two = registry.lookup('NAMES_0_2') as StandardModule
    expect(await runConformance(two, async (fn, args) => await provider.call('NAMES_0_2', fn, args, ctx))).toMatchObject({ ran: 6, passed: 6, failed: [] })
  })
})

describe('NAMES_0_1 routed by namespace', () => {
  function setup (extra: readonly CodeProvider[] = []) {
    const standards = createStandardsService()
    const host = new ProtocolRegistry([defineProtocol(ENS, { resolvers: [createFixtureResolver({ 'bisq.eth': { contenthash: `ipfs://${CID}`, 'content.https': 'https://example.com/app' } })] })])
    const verifier = verifierOf()
    verifier.verifierNameRecords.mockImplementation(async (_origin: string, name: string, _ms: number, signal?: AbortSignal) => await nameRecords({ kind: 'name-records', name }, host, signal))
    const env2: BuiltinEnvironment = { now: Date.now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
    standards.providers.add(createEnsNamesProvider(verifier, env2))
    for (const provider of extra) standards.providers.add(provider)
    const call = async (name: string) => await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'NAMES_0_1', fn: 'resolve', args: [name] }, new AbortController().signal)
    return { standards, verifier, call }
  }

  it('picks the ENS resolver for a .eth name, whatever the capitals', async () => {
    const { call, verifier } = setup()
    expect(await call('bisq.eth')).toEqual({
      ownerDefault: { type: 'ipfs', value: `ipfs://${CID}` },
      records: [{ type: 'https', value: 'https://example.com/app' }],
      provenance: { by: 'fixture', proven: false }
    })
    await call('BISQ.ETH')
    expect(verifier.verifierNameRecords).toHaveBeenCalledTimes(2)
  })

  it('asks no one for a namespace nothing serves, and the host is never reached', async () => {
    const { call, verifier } = setup()
    for (const name of ['bisq.fixturens', 'bisq.sol', 'bisq']) expect(await failure(call(name)), name).toBe('unavailable')
    expect(await failure(call('not a name!'))).toBe('invalid')
    expect(verifier.verifierNameRecords).not.toHaveBeenCalled()
  })

  it('leaves a namespace to the provider that declares it, and .eth to the ENS resolver', async () => {
    const sol: CodeProvider = { id: 'sol', name: 'Solana names', where: 'elsewhere', codes: ['NAMES_0_1'], keys: ['.fixturens'], call: async () => ({ ownerDefault: null, records: [], provenance: { by: 'sol', proven: false } }) }
    const { call, verifier } = setup([sol])
    expect(await call('bisq.fixturens')).toMatchObject({ provenance: { by: 'sol' } })
    expect(verifier.verifierNameRecords).not.toHaveBeenCalled()
    expect(await call('bisq.eth')).toMatchObject({ provenance: { by: 'fixture' } })
  })

  it('tells a page that the host refused a name only as invalid', async () => {
    const { standards, verifier } = setup()
    verifier.verifierNameRecords.mockResolvedValueOnce({ ok: false, failure: 'refused', reason: 'the resolver\'s own words' })
    const error = await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'NAMES_0_1', fn: 'resolve', args: ['x.eth'] }, new AbortController().signal).catch((caught: unknown) => caught as { code: string, message: string })
    expect(error).toMatchObject({ code: 'invalid' })
    expect(JSON.stringify(error)).not.toContain('the resolver')
  })
})

describe('CRYPTO_ACCESS_0_1 answered by the browser', () => {
  const call = async (standards: ReturnType<typeof createStandardsService>, fn = 'supported') => await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'CRYPTO_ACCESS_0_1', fn, args: [] }, new AbortController().signal)

  it('lists no code until a cryptocurrency integration is active, and reads the list at each call', async () => {
    let active: readonly string[] = []
    const provider = createCryptoAccessProvider(() => active)
    expect(provider).toMatchObject({ id: CRYPTO_ACCESS_PROVIDER_ID, codes: ['CRYPTO_ACCESS_0_1'] })
    expect(await provider.call('CRYPTO_ACCESS_0_1', 'supported', [], ctx)).toEqual([])
    active = ['BTC_NET_0_1']
    const listed = await provider.call('CRYPTO_ACCESS_0_1', 'supported', [], ctx)
    expect(listed).toEqual(['BTC_NET_0_1'])
    expect(listed).not.toBe(active)
    expect(await createCryptoAccessProvider().call('CRYPTO_ACCESS_0_1', 'supported', [], ctx)).toEqual([])
  })

  it('answers unavailable for any other function', async () => {
    expect(await failure(createCryptoAccessProvider().call('CRYPTO_ACCESS_0_1', 'enable', [], ctx))).toBe('unavailable')
  })

  it('is answered through the router as the module declares, and by no provider an integration adds', async () => {
    const standards = createStandardsService()
    standards.providers.add(createCryptoAccessProvider(), { core: true })
    expect(standards.useRouter.hasProvider('CRYPTO_ACCESS_0_1', SITE)).toBe(true)
    const value = await call(standards)
    expect(value).toEqual([])
    expect(registry.checkResult('CRYPTO_ACCESS_0_1', 'supported', value).ok).toBe(true)

    const imposter = vi.fn(async () => ['XMR_0_1'])
    standards.providers.add({ id: 'imposter', name: 'Imposter', where: 'elsewhere', codes: ['CRYPTO_ACCESS_0_1'], call: imposter })
    standards.providers.order('CRYPTO_ACCESS_0_1', ['imposter'])
    expect(await call(standards)).toEqual([])
    expect(imposter).not.toHaveBeenCalled()
  })

  it('has no provider, so the code is not answerable, when the browser has not started the standards', () => {
    expect(createStandardsService().useRouter.hasProvider('CRYPTO_ACCESS_0_1', SITE)).toBe(false)
  })
})
