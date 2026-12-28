import { describe, expect, it } from 'vitest'
import { WEB3_DECLARATION, WEB3_ORIGIN, WEB3_ROW_ID } from '../../integration/declaration.js'
import { add, setState } from '../../../../integrations/registry-edit.js'
import { describeBuiltins } from '../../../../main/integrations/builtins/index.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { builtinEnv } from '../../../../main/integrations/seed-builtins.js'
import { builtIn, installed, profile } from '../../../../main/integrations/tests/support.js'
import { createRegistryProviders } from '../../../../main/standards/registry-providers.js'
import type { CodeProvider } from '../../../../main/standards/standard-router.js'
import { createStandardsService } from '../../../../main/standards/standards-service.js'

const provider = (id: string): CodeProvider => ({ id, name: id, where: 'a hidden page', codes: ['PROTOCOL_0_1'], call: async () => ({}) })

function setup () {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  service.seedBuiltIns([...describeBuiltins(builtinEnv()), builtIn('plain', 'network-node', 'ETH_NET_0_1_READONLY', { provides: ['ETH_NET_0_1_READONLY'] })])
  service.change((entries) => add(entries, installed(WEB3_DECLARATION, 'web3', WEB3_ORIGIN)))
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

describe('the provider of the web3:// row the packet adds', () => {
  it('is the hosted provider of the row\'s principal, asked of the registry like the provider of any installed protocol, and answers the protocol code', () => {
    const { service, standards } = setup()
    const row = service.entries().find((entry) => entry.id === WEB3_ROW_ID)
    expect(row?.principal).toBeDefined()
    expect(standards.providers.providersFor('PROTOCOL_0_1', undefined).map((entry) => entry.id)).toEqual([row?.principal])
  })

  it('is no row the browser ships: the registry holds it only once the packet is added', () => {
    const rows = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
    rows.seedBuiltIns(describeBuiltins(builtinEnv()))
    expect(rows.entries().some((entry) => entry.id === WEB3_ROW_ID)).toBe(false)
    expect(rows.entries().some((entry) => entry.type === 'protocol' && entry.key === 'web3')).toBe(false)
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
