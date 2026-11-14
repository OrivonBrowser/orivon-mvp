// The built-in ENS row is the first resolver of `.eth` by default, so once it provides NAMES_PAY_0_1 it decides where a `.eth` name is paid, even when it fails: a
// second resolver of the ending is asked only when the person switches ENS off. The row is the one the browser seeds, bound to the provider the browser ships.

import { describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { topLevel } from '../../../standards/call-context.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import type { HostReplies } from '../../../protocols/verifier-host/protocol.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { ENS_ID } from '../../integrations/builtins/name-resolution.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { installed, profile } from '../../integrations/tests/support.js'
import type { BuiltinEnvironment, BuiltinVerifier } from '../builtin-providers/environment.js'
import { createEnsNamesProvider, ENS_PROVIDER_ID } from '../builtin-providers/names.js'
import { createRegistryProviders } from '../registry-providers.js'
import type { CodeProvider } from '../standard-router.js'
import { createStandardsService } from '../standards-service.js'

const SITE = 'https://shop.example'
const SECOND_ORIGIN = 'https://second.example'
const ENS_ACCOUNT = '0xd8dA6BF26964aF9D7eEd9e03E53415D37aA96045'
const SECOND_ACCOUNT = '0x71C7656EC7ab88b098defB751B7401B5f6d8976F'
const never = new AbortController().signal

function world (ens: HostReplies['name-pay-to']) {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const standards = createStandardsService({ now: Date.now })
  const table = createRegistryProviders({ integrations: { ...service, revocationOf: () => undefined }, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) })
  standards.providers.govern(table)
  const askedOfEns = vi.fn(async () => ens)
  const unused = (): never => { throw new Error('unexpected request') }
  const verifier = { verifierEthRpc: unused, verifierNameRecords: async () => ({ ok: false as const, failure: 'unavailable' as const, reason: 'no node answered' }), verifierNamePayTo: askedOfEns } as never as BuiltinVerifier
  const env: BuiltinEnvironment = { now: Date.now, partiesOf: (context) => standards.router.partiesOf(context), routedApp: () => false }
  const ensProvider = createEnsNamesProvider(verifier, env)
  standards.providers.add(ensProvider)
  table.bind(ENS_ID, ENS_PROVIDER_ID)

  const askedOfSecond: string[] = []
  const declaration = { type: 'name-resolution' as const, id: 'second', name: 'SECOND', namespaces: ['.eth'], codes: ['NAMES_0_1', 'NAMES_PAY_0_1'] }
  expect(service.install(installed(declaration, '.eth', SECOND_ORIGIN)).ok).toBe(true)
  const second: CodeProvider = {
    id: 'second-adapter', name: 'second', where: 'this computer', codes: ['NAMES_0_1', 'NAMES_PAY_0_1'],
    call: async (_code, fn) => {
      askedOfSecond.push(fn)
      return fn === 'payTo' ? { recipient: SECOND_ACCOUNT, provenance: { by: 'second', proven: true } } : { ownerDefault: null, records: [], provenance: { by: 'second', proven: true } }
    }
  }
  standards.providers.add(second)
  table.bind(`${SECOND_ORIGIN}#second`, second.id)

  const payTo = async (name = 'pay.eth'): Promise<unknown> =>
    await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'NAMES_PAY_0_1', fn: 'payTo', args: [name, 60] }, never).then((value) => value, (error: unknown) => error)
  return { service, standards, askedOfEns, askedOfSecond, payTo }
}

const answered: HostReplies['name-pay-to'] = { ok: true, recipient: ENS_ACCOUNT, provenance: { by: 'Helios', proven: true, block: 21 } }

describe('the ENS row and a second resolver of .eth', () => {
  it('lists the ENS row first for a payment lookup, with the second resolver behind it', () => {
    const { standards } = world(answered)
    expect(standards.providers.providersFor('NAMES_PAY_0_1').map((provider) => provider.id)).toEqual([ENS_PROVIDER_ID, 'second-adapter'])
  })

  it('is answered by ENS, with its proof, and the second resolver is never asked', async () => {
    const { payTo, askedOfEns, askedOfSecond } = world(answered)
    expect(await payTo()).toEqual({ recipient: ENS_ACCOUNT, provenance: { by: 'Helios', proven: true, block: 21 } })
    expect(askedOfEns).toHaveBeenCalledTimes(1)
    expect(askedOfSecond).toEqual([])
  })

  it('ends unavailable when the ENS row is on and fails, and the second resolver is never asked', async () => {
    const { payTo, askedOfEns, askedOfSecond } = world({ ok: false, failure: 'unavailable', reason: 'no node answered' })
    expect(await payTo()).toMatchObject({ code: 'unavailable' })
    expect(askedOfEns).toHaveBeenCalledTimes(1)
    expect(askedOfSecond).toEqual([])
  })

  it('leaves a name lookup its walk: the second resolver answers a lookup the ENS row failed', async () => {
    const { standards, askedOfSecond } = world({ ok: false, failure: 'unavailable', reason: 'no node answered' })
    const lookup = await standards.useRouter.call({ ...topLevel(SITE, Date.now(), 10_000), code: 'NAMES_0_1', fn: 'resolve', args: ['pay.eth'] }, never).then((value) => value, (error: unknown) => error)
    expect(lookup).toMatchObject({ provenance: { by: 'SECOND', proven: false } })
    expect(askedOfSecond).toEqual(['resolve'])
  })

  it('is answered by the second resolver only when the person switches ENS off', async () => {
    const { service, standards, payTo, askedOfEns, askedOfSecond } = world({ ok: false, failure: 'unavailable', reason: 'no node answered' })
    service.change((entries) => setState(entries, { id: ENS_ID, key: '.eth' }, 'off'))
    expect(standards.providers.providersFor('NAMES_PAY_0_1').map((provider) => provider.id)).toEqual(['second-adapter'])
    expect(await payTo()).toMatchObject({ recipient: SECOND_ACCOUNT })
    expect(askedOfEns).not.toHaveBeenCalled()
    expect(askedOfSecond).toEqual(['payTo'])
  })
})
