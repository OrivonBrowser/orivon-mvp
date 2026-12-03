import { describe, expect, it } from 'vitest'
import { WEB3_ROW_ID } from '../../integration/declaration.js'
import { setState } from '../../../../integrations/registry-edit.js'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { builtIn, profile } from '../../../../main/integrations/tests/support.js'
import { createRegistryProviders } from '../../../../main/standards/registry-providers.js'
import type { CodeProvider } from '../../../../main/standards/standard-router.js'
import { createStandardsService } from '../../../../main/standards/standards-service.js'

const provider = (id: string): CodeProvider => ({ id, name: id, where: 'a hidden page', codes: ['PROTOCOL_0_1'], call: async () => ({}) })

function setup () {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([...describeBuiltins(builtinEnv()), builtIn('plain', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] })])
  const standards = createStandardsService({ now: Date.now })
  const asked: string[] = []
  const table = createRegistryProviders({
    integrations: service,
    held: (code) => standards.providers.held(code),
    coreFor: (code) => standards.providers.coreFor(code),
    hosted: (entry) => { asked.push(entry.id); return entry.principal === undefined ? undefined : provider(entry.principal) }
  })
  standards.providers.govern(table)
  return { service, standards, asked }
}

describe('the provider of the built-in web3:// row', () => {
  it('is the hosted provider of the row\'s principal, asked of the registry like the provider of an installed protocol, and answers the protocol code', () => {
    const { service, standards } = setup()
    const row = service.entries().find((entry) => entry.id === WEB3_ROW_ID)
    expect(row?.principal).toBeDefined()
    expect(standards.providers.providersFor('PROTOCOL_0_1', undefined).map((entry) => entry.id)).toEqual([row?.principal])
  })

  it('leaves the rows that run no bundle of the browser\'s own to the providers bound to them', () => {
    const { asked, standards } = setup()
    standards.providers.providersFor('ETH_NET_0_1_READONLY', undefined)
    expect(asked).not.toContain('builtin:plain')
  })

  it('is no provider once the row is switched off, and again once it is switched on', () => {
    const { service, standards } = setup()
    const key = service.entries().find((entry) => entry.id === WEB3_ROW_ID)?.key as string
    service.change((entries) => setState(entries, { id: WEB3_ROW_ID, key }, 'off'))
    expect(standards.providers.providersFor('PROTOCOL_0_1', undefined)).toEqual([])
    service.change((entries) => setState(entries, { id: WEB3_ROW_ID, key }, 'on'))
    expect(standards.providers.providersFor('PROTOCOL_0_1', undefined)).toHaveLength(1)
  })
})
