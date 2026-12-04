// Which account controls a name is decided by the first resolver of its namespace, the way where a name is paid is: the built-in ENS row answers it for `.eth` through
// the verifier host, with who answered and whether it proved the answer, and a failure of it ends the call, so a second resolver of the namespace is asked only when
// the person switches the ENS row off. The `.og` row answers no owner.

import { describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createStandardRegistry } from '../../../standards/registry.js'
import { runConformance } from '../../../standards/conformance.js'
import type { StandardModule } from '../../../standards/module-format.js'
import { BUILTIN_ADDRESSES } from '../../../protocols/builtin.js'
import { nameOwner } from '../../../protocols/verifier-host/name-owner.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ENS_ID } from '../../integrations/builtins/name-resolution.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { installed, profile } from '../../integrations/tests/support.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEnsNamesProvider, createOgNamesProvider, ENS_PROVIDER_ID } from '../builtin-providers/names.js'
import { createRegistryProviders } from '../registry-providers.js'
import type { CodeProvider, ProviderContext } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const SITE = 'https://shop.example'
const SECOND_ORIGIN = 'https://second.example'
const OWNER = `0x${'ab'.repeat(20)}`
const SECOND_OWNER = `0x${'cd'.repeat(20)}`
const CODE = 'NAMES_OWNER_0_1'
const never = new AbortController().signal
const NOW = 1_000_000
const ctx: ProviderContext = { depth: 1, deadlineAt: NOW + 20_000, signal: never }
const env: BuiltinEnvironment = { now: () => NOW, partiesOf: (context) => context === ctx ? { caller: SITE } : undefined, routedApp: () => false }
const registry = createStandardRegistry(OFFICIAL_MODULES)
const module = registry.lookup(CODE) as StandardModule

const answered: HostReplies['name-owner'] = { ok: true, owner: OWNER, wrapped: false, registry: 'v1', entry: 'bisq.eth', ipnsKey: null, provenance: { by: 'Helios', proven: true, block: 21 } }

const verifierOf = (reply: HostReplies['name-owner']) => {
  const unused = (): never => { throw new Error('unexpected request') }
  const owner = vi.fn(async () => reply)
  return { verifier: { verifierEthRpc: unused, verifierNameRecords: unused, verifierNamePayTo: unused, verifierNameOwner: owner } as unknown as BuiltinVerifier, owner }
}

async function failure (promise: Promise<unknown>): Promise<string> {
  try {
    await promise
    return 'resolved'
  } catch (error) {
    return (error as { code?: string }).code ?? String(error)
  }
}

describe('NAMES_OWNER_0_1 over the ENS resolver', () => {
  it('serves .eth names, lists the code, and asks the host for the name on the route of the caller', async () => {
    const { verifier, owner } = verifierOf(answered)
    const provider = createEnsNamesProvider(verifier, env)
    expect(provider.codes).toContain(CODE)
    expect(provider.keys).toEqual(['.eth'])
    const value = await provider.call(CODE, 'owner', ['bisq.eth'], ctx)
    expect(value).toEqual({ owner: OWNER, provenance: { by: 'Helios', proven: true, block: 21 } })
    expect(registry.checkResult(CODE, 'owner', value).ok).toBe(true)
    expect(owner).toHaveBeenCalledWith(SITE, 'bisq.eth', 20_000, ctx.signal)
  })

  it('writes the account in lower case and hands over the module\'s fields and no other', async () => {
    const noisy = { ...answered, owner: OWNER.toUpperCase().replace('0X', '0x'), provenance: { by: 'fixture', proven: false, extra: 1 } } as unknown as HostReplies['name-owner']
    const value = await createEnsNamesProvider(verifierOf(noisy).verifier, env).call(CODE, 'owner', ['bisq.eth'], ctx)
    expect(value).toEqual({ owner: OWNER, provenance: { by: 'fixture', proven: false } })
  })

  it('answers a name that has no owner as an answer, unproven, and not as a failure', async () => {
    const value = await createEnsNamesProvider(verifierOf({ ok: false, failure: 'not-found', reason: 'no owner' }).verifier, env).call(CODE, 'owner', ['nobody.eth'], ctx)
    expect(value).toEqual({ owner: null, provenance: { by: 'Orivon', proven: false } })
    expect(registry.checkResult(CODE, 'owner', value).ok).toBe(true)
  })

  it('maps a refusal of the host to invalid, a size limit to limit, and a source that could not serve or lied to unavailable', async () => {
    const code = async (failureKind: 'refused' | 'unavailable' | 'unverifiable' | 'limit'): Promise<string> =>
      await failure(createEnsNamesProvider(verifierOf({ ok: false, failure: failureKind, reason: 'why' }).verifier, env).call(CODE, 'owner', ['bisq.eth'], ctx))
    expect(await code('refused')).toBe('invalid')
    expect(await code('limit')).toBe('limit')
    for (const kind of ['unavailable', 'unverifiable'] as const) expect(await code(kind), kind).toBe('unavailable')
  })

  it('answers unavailable for any other function of the code, and for a context the router did not hand out, without asking the host', async () => {
    const { verifier, owner } = verifierOf(answered)
    const provider = createEnsNamesProvider(verifier, env)
    expect(await failure(provider.call(CODE, 'resolve', ['bisq.eth'], ctx))).toBe('unavailable')
    expect(await failure(provider.call(CODE, 'owner', ['bisq.eth'], { ...ctx }))).toBe('unavailable')
    expect(owner).not.toHaveBeenCalled()
  })

  it('passes the official vectors of the module, over the host\'s own read of a name', async () => {
    const hosted = { ...verifierOf(answered).verifier, verifierNameOwner: async (_origin: string, name: string, _ms: number, signal?: AbortSignal) =>
      await nameOwner({ kind: 'name-owner', name }, { ethNet: undefined as never, registry: { addresses: BUILTIN_ADDRESSES, resolve: async () => { throw new Error('no records read') } }, fixture: () => ({ owner: OWNER, ipnsKey: null }) }, signal) } as BuiltinVerifier
    const provider = createEnsNamesProvider(hosted, env)
    const report = await runConformance(module, async (fn, args) => await provider.call(CODE, fn, args, ctx))
    expect(report).toMatchObject({ ran: 1, passed: 1, failed: [] })
  })

  it('is no code the .og row answers', () => {
    expect(createOgNamesProvider().codes).not.toContain(CODE)
  })
})

function world (ens: HostReplies['name-owner']) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const standards = createStandardsService({ now: Date.now })
  const table = createRegistryProviders({ integrations: { ...service, revocationOf: () => undefined }, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
  standards.providers.govern(table)
  const { verifier, owner } = verifierOf(ens)
  const live: BuiltinEnvironment = { now: Date.now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  standards.providers.add(createEnsNamesProvider(verifier, live))
  table.bind(ENS_ID, ENS_PROVIDER_ID)
  const askedOfSecond: string[] = []
  const declaration = { type: 'name-resolution' as const, id: 'second', name: 'SECOND', namespaces: ['.eth'], codes: ['NAMES_0_1', CODE] }
  expect(service.install(installed(declaration, '.eth', SECOND_ORIGIN)).ok).toBe(true)
  const second: CodeProvider = {
    id: 'second-adapter', name: 'second', where: 'this computer', codes: ['NAMES_0_1', CODE],
    call: async (_code, fn) => {
      askedOfSecond.push(fn)
      return fn === 'owner' ? { owner: SECOND_OWNER, provenance: { by: 'second', proven: true } } : { ownerDefault: null, records: [], provenance: { by: 'second', proven: true } }
    }
  }
  standards.providers.add(second)
  table.bind(`${SECOND_ORIGIN}#second`, second.id)
  const ownerOf = async (name = 'bisq.eth'): Promise<unknown> =>
    await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: CODE, fn: 'owner', args: [name] }, never).then((value) => value, (error: unknown) => error)
  return { service, standards, owner, askedOfSecond, ownerOf }
}

describe('the ENS row and a second resolver of .eth, asked who controls a name', () => {
  it('lists the ENS row first, with the second resolver behind it', () => {
    const { standards } = world(answered)
    expect(standards.providers.providersFor(CODE).map((provider) => provider.id)).toEqual([ENS_PROVIDER_ID, 'second-adapter'])
  })

  it('is answered by ENS, with its proof, and the second resolver is never asked', async () => {
    const { ownerOf, owner, askedOfSecond } = world(answered)
    expect(await ownerOf()).toEqual({ owner: OWNER, provenance: { by: 'Helios', proven: true, block: 21 } })
    expect(owner).toHaveBeenCalledTimes(1)
    expect(askedOfSecond).toEqual([])
  })

  it('ends unavailable when the ENS row is on and fails, and the second resolver is never asked', async () => {
    const { ownerOf, owner, askedOfSecond } = world({ ok: false, failure: 'unavailable', reason: 'no node answered' })
    expect(await ownerOf()).toMatchObject({ code: 'unavailable' })
    expect(owner).toHaveBeenCalledTimes(1)
    expect(askedOfSecond).toEqual([])
  })

  it('is answered by the second resolver, under its own name, only when the person switches ENS off', async () => {
    const { service, standards, ownerOf, owner, askedOfSecond } = world({ ok: false, failure: 'unavailable', reason: 'no node answered' })
    service.change((entries) => setState(entries, { id: ENS_ID, key: '.eth' }, 'off'))
    expect(standards.providers.providersFor(CODE).map((provider) => provider.id)).toEqual(['second-adapter'])
    expect(await ownerOf()).toEqual({ owner: SECOND_OWNER, provenance: { by: 'SECOND', proven: true } })
    expect(owner).not.toHaveBeenCalled()
    expect(askedOfSecond).toEqual(['owner'])
  })

  it('has no resolver for a name of a namespace none serves', async () => {
    const { ownerOf } = world(answered)
    expect(await ownerOf('shop.sol')).toMatchObject({ code: 'unavailable' })
  })
})
