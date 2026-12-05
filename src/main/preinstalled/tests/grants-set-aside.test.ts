// "Start with a new list" on grants.json: the file that holds the accepted declarations of the integrations is set aside, so the next start has the packet's row and no record of what the person accepted for it.
// A name under the packet's namespace never reaches the engine row, which is DNS, on the way: it is closed while the file cannot be used, and afterwards the packet's row stays above the engine row,
// where a call it cannot answer ends the chain (`protocols/verifier-host/tests/name-chain-failed-row.test.ts`) and a call it answers is its own.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { engineRowOf } from '../../../integrations/engine-order.js'
import { NAME_ROUTER } from '../../../protocols/name-router.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import { RegistryStore } from '../../integrations/registry-store.js'
import { setAsideList } from '../../integrations/set-aside-list.js'
import { installed, seeded } from '../../integrations/tests/support.js'
import { createRegistryProviders } from '../../standards/registry-providers.js'
import { createStandardsService } from '../../standards/standards-service.js'
import { nameGroupsOf } from '../../verifier/name-router-feed.js'
import { nameRouterSubsystem } from '../../verifier/name-router-subsystem.js'
import { PENDING_RESOLVERS } from '../../verifier/pending-resolvers.js'
import type { ListedSite } from '../listed.js'
import { seedPendingResolvers } from '../pending-seed.js'
import { createPreinstallRecord } from '../record.js'

// The test seam of the name router's subsystem makes requests through Electron's modules, which a unit run has none of.
vi.mock('electron', () => ({ app: {}, net: {}, session: {}, utilityProcess: {} }))

const ORIGIN = 'https://packet.example'
const AT = Date.UTC(2026, 11, 5, 8, 0, 0)
const packet: ListedSite = { site: { address: 'packet.example', folder: 'ens', ids: ['ens'], bundleHash: `sha256:${'a'.repeat(64)}`, publisher: { kind: 'fixed' } }, read: undefined, namespaces: ['.eth'] }
const CODE = 'NAMES_0_2'
const GRANTS = 'grants.json'
const RESOLVER: Integration = { type: 'name-resolution', id: 'names', name: 'NAMES', namespaces: ['.eth'], codes: [CODE] }

let userData = ''
beforeEach(() => {
  userData = mkdtempSync(join(tmpdir(), 'orivon-grants-set-aside-'))
  // The packet was added: the record says so, its row is in the list, and the list of accepted declarations is one another version wrote.
  const record = createPreinstallRecord({ userData, log: () => {} })
  record.start(ORIGIN)
  record.finish(ORIGIN, 'installed', true)
  new RegistryStore(userData, { writable: true, log: () => {} }).save([], seeded(installed(RESOLVER, '.eth', ORIGIN)))
  writeFileSync(join(userData, 'integrations', GRANTS), '{"version":2,"grants":[]}')
})
afterEach(() => {
  rmSync(userData, { recursive: true, force: true })
  PENDING_RESOLVERS.set([])
  NAME_ROUTER.setGroups([])
  vi.restoreAllMocks()
})

const start = () => {
  const service = createIntegrationsService({ userData, privateSession: false, log: () => {} })
  service.seedBuiltIns([engineRowOf('*'), engineRowOf('.eth')])
  return service
}
const groupOf = (service: ReturnType<typeof start>) => nameGroupsOf(service, new Set(), () => {}, [], PENDING_RESOLVERS.packets()).find((group) => group.key === '.eth')
const ctxOf = (integrations: unknown) => ({ app: { getPath: () => userData }, privateSession: false, integrations }) as never

describe('a new list of accepted declarations', () => {
  it('keeps every name under the packet\'s namespace off the engine row while the file cannot be used, and afterwards', async () => {
    const first = start()
    expect(first.unusableFiles(), 'the file cannot be used').toEqual([GRANTS])
    await seedPendingResolvers(ctxOf(first), [packet])
    expect(PENDING_RESOLVERS.packets().map(({ namespace, state }) => [namespace, state]), 'closed while the file cannot be used').toEqual([['.eth', 'unreadable']])
    expect(groupOf(first)?.rows.map(({ kind, state }) => [kind, state]), 'the packet\'s row asks, the engine row is off').toEqual([['integration', 'on'], ['engine', 'off']])
    await nameRouterSubsystem.afterReady?.({ integrations: first } as never)
    NAME_ROUTER.record('shop.eth', 'address', undefined)
    expect(NAME_ROUTER.answeredBy('shop.eth', undefined), 'only the packet\'s row can answer').toEqual([`${ORIGIN}#names`])

    expect(setAsideList(userData, GRANTS, AT)).toMatchObject({ ok: true })
    PENDING_RESOLVERS.set([])
    const restarted = start()
    expect(restarted.unusableFiles(), 'the new list can be used').toEqual([])
    expect(restarted.grants.get(restarted.entries().find((entry) => !entry.builtIn)?.principal as never), 'it holds no record of what was accepted').toBeUndefined()
    await seedPendingResolvers(ctxOf(restarted), [packet])
    expect(PENDING_RESOLVERS.packets(), 'the record says the packet was added, and the registry can be read for its row').toEqual([])

    // The packet's row is in the group, on and above the engine row: no name of the namespace is the engine's before the row has answered.
    expect(groupOf(restarted)?.rows.map(({ kind, state }) => [kind, state])).toEqual([['integration', 'on'], ['engine', 'on']])
    await nameRouterSubsystem.afterReady?.({ integrations: restarted } as never)
    expect(NAME_ROUTER.pathOf('shop.eth')).toBe('integration')
  })

  it('leaves the packet\'s row the only one asked: with nothing that can answer for it, the call ends unavailable and the chain stops there', async () => {
    expect(setAsideList(userData, GRANTS, AT)).toMatchObject({ ok: true })
    const restarted = start()
    const standards = createStandardsService({ now: Date.now })
    standards.providers.govern(createRegistryProviders({ integrations: restarted, held: (code) => standards.providers.held(code), coreFor: (code) => standards.providers.coreFor(code) }))
    const row = restarted.entries().find((entry) => !entry.builtIn)
    expect(row?.principal, 'the packet\'s row is installed').toBeDefined()
    await expect(standards.router.callInternal('internal:verifier', CODE, 'resolve', ['shop.eth'], { onBehalfOf: 'load of shop.eth', provider: row?.principal as string })).rejects.toMatchObject({ code: 'unavailable' })
  })
})
