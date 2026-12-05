// The IPFS node's page is started by the browser whenever one of its rows is not Off and it was given Background execution (which the install a packet is added by gives, since the
// switch is drawn on). So it runs only while the person's node row is on if the node's rows follow that row: these read the page's start from the same rule the browser uses
// (`installedHostSpec`), over a registry with the real rows of the package.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { setState } from '../../../../integrations/registry-edit.js'
import type { LoaderStorage } from '../../../../loader/index.js'
import { BACKGROUND_GRANT_ID } from '../../../../standards/risk-table.js'
import { installedHostSpec } from '../../../../main/integration-host/installed-host-spec.js'
import { loadOrderOf } from '../../../../main/integrations/builtins/loading.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import type { IntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { migrateLoadOrder } from '../../../../main/integrations/migrate-load-order.js'
import { builtinEnv, seedBuiltins } from '../../../../main/integrations/seed-builtins.js'
import { IPFS_CARRIES, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../../../main/integrations/tests/ipfs-packet.test-helpers.js'
import { grantFor, installed, nodeDeclaration, profile } from '../../../../main/integrations/tests/support.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { followNodeRow } from '../node-follows-row.js'
import type { NodeRowRegistry } from '../node-follows-row.js'

const BUNDLES = {} as unknown as LoaderStorage
const PRINCIPAL = integrationPrincipal(IPFS_PACKET_ORIGIN, IPFS_NODE_DECLARATION.id)!
/** The record the install leaves for the node's page: its own grant and Background execution, which the question draws on and a pre-installed packet is answered as drawn. */
const GRANT = grantFor(IPFS_NODE_DECLARATION, IPFS_PACKET_ORIGIN, { bundleHash: 'b'.repeat(64), grants: [{ id: 'network-node', risk: 8, optional: false, on: true }, { id: BACKGROUND_GRANT_ID, risk: 3, optional: true, on: true }] })
/** What a profile that chose public gateways held in the settings file. */
const GATEWAYS_CHOSEN = 'owner:on ipfs-node:off swarm-node:on ipfs-gateways:on https:on http:off'

function start (dir = profile()): IntegrationsService {
  const service = createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
  seedBuiltins(service, builtinEnv())
  return service
}
/** The node's integration added as the install adds it: a row for each code it answers. */
const addNode = (service: IntegrationsService): void => {
  for (const code of IPFS_NODE_DECLARATION.codes) expect(service.install(installed(IPFS_NODE_DECLARATION, code, IPFS_PACKET_ORIGIN)).ok).toBe(true)
}
/** The host the browser would start for the node's page now, or null: what starts at the browser's start and what a switch puts to sleep. */
const hostOf = (service: IntegrationsService): ReturnType<typeof installedHostSpec> =>
  installedHostSpec({ entries: () => service.entries(), grants: { get: (asked: string) => asked === PRINCIPAL ? GRANT : undefined } } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, PRINCIPAL, () => [], true)
const nodeStates = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id).map((entry) => entry.state)
const personsRow = (service: IntegrationsService): string | undefined => loadOrderOf(service.entries()).find((row) => row.id === IPFS_NODE_ROW)?.mode
const setPersonsRow = (service: IntegrationsService, mode: 'on' | 'ask' | 'off'): void => { expect(service.change((rows) => setState(rows, { id: IPFS_NODE_ROW, key: 'ipfs' }, mode)).ok).toBe(true) }
const settingsHolding = (text: string): { retiredValue: () => unknown, dropRetired: () => void } => ({ retiredValue: () => text, dropRetired: () => {} })

describe('the IPFS node runs only while the person\'s node row is on', () => {
  it('starts nothing for a profile that chose public gateways when the packet arrives after the choice was read: the node\'s rows are never On, whichever of the package\'s rows comes first', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    const seen: Array<{ readonly host: boolean, readonly person: string | undefined }> = []
    service.onChange(() => { seen.push({ host: hostOf(service) !== null, person: personsRow(service) }) })
    service.carryModes(IPFS_CARRIES)
    expect(migrateLoadOrder({ service, settings: settingsHolding(GATEWAYS_CHOSEN), carries: IPFS_CARRIES, log: () => {} })).toBe('migrated')
    addNode(service)
    expect(hostOf(service), 'the node\'s rows arrived and the person\'s row is not in the registry yet').toBeNull()
    installIpfsPacket(service)
    expect(personsRow(service)).toBe('off')
    expect(hostOf(service)).toBeNull()
    expect(nodeStates(service)).toEqual(['off', 'off'])
    expect(seen.length).toBeGreaterThan(0)
    expect(seen.filter((each) => each.host || each.person === 'on'), 'no reader of the registry saw a host to start, or the node row On').toEqual([])
  })

  it('starts nothing at a later start of that profile, with the packet in the registry before anything else', () => {
    const dir = profile()
    const first = start(dir)
    followNodeRow(first, IPFS_PACKET_ORIGIN)
    first.carryModes(IPFS_CARRIES)
    migrateLoadOrder({ service: first, settings: settingsHolding(GATEWAYS_CHOSEN), carries: IPFS_CARRIES, log: () => {} })
    installIpfsPacket(first)
    addNode(first)
    const next = start(dir)
    followNodeRow(next, IPFS_PACKET_ORIGIN)
    expect(hostOf(next)).toBeNull()
    expect(nodeStates(next)).toEqual(['off', 'off'])
  })

  it('follows the node row as the person turns it Off, Ask and On: the node\'s page starts only while it is not Off', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    installIpfsPacket(service)
    expect(hostOf(service), 'the package declares the node row On').toMatchObject({ principal: PRINCIPAL, background: true })
    expect(nodeStates(service)).toEqual(['on', 'on'])
    setPersonsRow(service, 'off')
    expect(hostOf(service), 'its row is Off').toBeNull()
    setPersonsRow(service, 'ask')
    expect(hostOf(service), 'the person turned it on, here an Ask').toMatchObject({ principal: PRINCIPAL, background: true })
    setPersonsRow(service, 'off')
    expect(hostOf(service)).toBeNull()
    setPersonsRow(service, 'on')
    expect(hostOf(service)).toMatchObject({ background: true })
  })

  it('switches the node off when a carry turns the person\'s row Off after the rows are in the registry', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    installIpfsPacket(service)
    expect(hostOf(service), 'the rows arrived in the modes the package declares').not.toBeNull()
    const [nodeCarry] = IPFS_CARRIES
    expect(service.keepEarlierModes([{ carry: nodeCarry as NonNullable<typeof nodeCarry>, mode: 'off' }])).toBe(true)
    expect(service.carryModes(IPFS_CARRIES)).toBe(1)
    expect(personsRow(service)).toBe('off')
    expect(hostOf(service)).toBeNull()
    expect(nodeStates(service)).toEqual(['off', 'off'])
  })

  it('keeps off a node the person switched off in Integrations while the node row is on, and starts nothing when they switch it on while the node row is Off', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    installIpfsPacket(service)
    for (const node of service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id)) expect(service.change((rows) => setState(rows, node, 'off')).ok).toBe(true)
    expect(service.install(installed(nodeDeclaration('other', ['BTC_NET_0_1']), 'BTC_NET_0_1', 'https://other.example')).ok).toBe(true)
    expect(hostOf(service), 'the person\'s switch stands while the node row stays on').toBeNull()
    setPersonsRow(service, 'off')
    for (const node of service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id)) service.change((rows) => setState(rows, node, 'on'))
    expect(hostOf(service), 'the node row is Off, so the rows are put back Off').toBeNull()
  })

  it('does not make the node another integration answers for the same code idle when the node row is turned on', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    installIpfsPacket(service)
    setPersonsRow(service, 'off')
    const theirs = nodeDeclaration('theirs', ['IPFS_0_1'])
    expect(service.install(installed(theirs, 'IPFS_0_1', 'https://other.example')).ok).toBe(true)
    const own = service.entries().find((entry) => entry.type === 'network-node' && entry.key === 'IPFS_0_1' && entry.declaration?.id === 'theirs')
    expect(own).toBeDefined()
    expect(service.change((rows) => setState(rows, own!, 'on')).ok).toBe(true)
    setPersonsRow(service, 'on')
    const states = (key: string): string[] => service.entries().filter((entry) => entry.type === 'network-node' && entry.key === key).map((entry) => `${entry.declaration?.id ?? ''}:${entry.state}`)
    expect(states('IPFS_0_1')).toEqual(expect.arrayContaining(['theirs:on', 'ipfs-node:off']))
    expect(states('IPFS_0_2')).toEqual(['ipfs-node:on'])
  })

  it('says once why when the registry cannot keep the change, and leaves the rows as they are', () => {
    const service = start()
    addNode(service)
    installIpfsPacket(service)
    setPersonsRow(service, 'off')
    const listeners: Array<() => void> = []
    const messages: string[] = []
    const refusing: NodeRowRegistry = { entries: () => service.entries(), change: () => ({ ok: false, reason: 'not-saved' }), onChange: (listener) => { listeners.push(listener); return () => {} } }
    followNodeRow(refusing, IPFS_PACKET_ORIGIN, (message) => { messages.push(message) })
    for (const listener of listeners) listener()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('not-saved')
  })
})
