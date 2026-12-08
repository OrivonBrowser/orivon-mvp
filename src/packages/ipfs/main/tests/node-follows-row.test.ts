// The IPFS node's page is started by the browser whenever one of its rows is not Off and it was given Background execution (which the install a packet is added by gives, since the
// switch is drawn on). So it runs only while the person's node row is on if the node's rows follow that row: these read the page's start from the same rule the browser uses
// (`installedHostSpec`), over a registry with the real rows of the package.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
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
import { INSTALLED_FILE, INTEGRATIONS_DIR } from '../../../../main/integrations/stored-file.js'
import { IPFS_CARRIES, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../../../main/integrations/tests/ipfs-packet.test-helpers.js'
import { grantFor, installed, nodeDeclaration, profile } from '../../../../main/integrations/tests/support.js'
import type { Integration } from '../../../../contracts/index.js'
import { IPFS_DECLARATION } from '../../integration/declaration.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { OWNED_OFFS_FILE, fileOwnedOffs, followNodeRow, memoryOwnedOffs } from '../node-follows-row.js'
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
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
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
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
  })

  it('follows the node row as the person turns it Off, Ask and On: the node\'s page starts only while it is not Off', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    installIpfsPacket(service)
    expect(hostOf(service), 'the package declares the node row On').toMatchObject({ principal: PRINCIPAL, background: true })
    expect(nodeStates(service)).toEqual(['on', 'on', 'on'])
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
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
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
    const refusing: NodeRowRegistry = { entries: () => service.entries(), revocationOf: () => undefined, blockedFiles: () => [], holdsUnreadableId: () => false, inStep: service.inStep, change: () => ({ ok: false, reason: 'not-saved' }), onChange: (listener) => { listeners.push(listener); return () => {} } }
    followNodeRow(refusing, IPFS_PACKET_ORIGIN, memoryOwnedOffs(), (message) => { messages.push(message) })
    for (const listener of listeners) listener()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('not-saved')
  })
})

describe('the node runs only while its row is read, not merely while the row is On', () => {
  /** The package's own `ipfs` reader: the protocol row that reads the node row. */
  const readerOf = (service: IntegrationsService) => service.entries().find((entry) => entry.type === 'protocol' && entry.key === 'ipfs' && entry.origin === IPFS_PACKET_ORIGIN)!
  const withNodeRow = (): IntegrationsService => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    expect(personsRow(service), 'the package declares the node row On').toBe('on')
    expect(nodeStates(service)).toEqual(['on', 'on', 'on'])
    return service
  }

  it('switches the node\'s rows Off when the package\'s ipfs row is switched Off alone: the node row stays On but nothing reads it, and puts them back when it is switched on again', () => {
    const service = withNodeRow()
    expect(service.change((rows) => setState(rows, readerOf(service), 'off')).ok).toBe(true)
    expect(personsRow(service), 'the person\'s node row is as it was').toBe('on')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    expect(hostOf(service), 'no host runs for a row nothing reads').toBeNull()
    expect(service.change((rows) => setState(rows, readerOf(service), 'on')).ok).toBe(true)
    expect(nodeStates(service)).toEqual(['on', 'on', 'on'])
    expect(hostOf(service)).toMatchObject({ background: true })
  })

  it('switches them Off while another integration holds ipfs:// and leaves the package\'s ipfs row idle, and puts them back when the package takes it again', () => {
    const service = withNodeRow()
    const theirs: Integration = { ...IPFS_DECLARATION, id: 'theirs', name: 'Theirs', schemes: ['ipfs'], loadRows: [] }
    expect(service.install(installed(theirs, 'ipfs', 'https://other.example')).ok).toBe(true)
    expect(nodeStates(service), 'an added protocol starts idle beside the one in use').toEqual(['on', 'on', 'on'])
    const other = service.entries().find((entry) => entry.type === 'protocol' && entry.key === 'ipfs' && entry.origin === 'https://other.example')!
    expect(service.change((rows) => setState(rows, other, 'on')).ok).toBe(true)
    expect(readerOf(service).state).toBe('idle')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    expect(hostOf(service)).toBeNull()
    expect(service.change((rows) => setState(rows, readerOf(service), 'on')).ok).toBe(true)
    expect(nodeStates(service)).toEqual(['on', 'on', 'on'])
  })

  it('keeps the rows Off across a restart while nothing reads the node row', () => {
    const dir = profile()
    const first = start(dir)
    followNodeRow(first, IPFS_PACKET_ORIGIN, fileOwnedOffs(dir, () => {}), () => {})
    addNode(first)
    installIpfsPacket(first)
    expect(first.change((rows) => setState(rows, readerOf(first), 'off')).ok).toBe(true)
    const next = start(dir)
    followNodeRow(next, IPFS_PACKET_ORIGIN, fileOwnedOffs(dir, () => {}), () => {})
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    expect(hostOf(next)).toBeNull()
  })
})

describe('the follower puts back only the rows it switched Off itself, each to the state it was in', () => {
  const nodeRows = (service: IntegrationsService) => service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id)
  /** The person switches the node's integration Off in Integrations, row by row. */
  const personSwitchesNodeOff = (service: IntegrationsService): void => { for (const node of nodeRows(service)) expect(service.change((rows) => setState(rows, node, 'off')).ok).toBe(true) }
  const personSwitchesNodeOn = (service: IntegrationsService): void => { for (const node of nodeRows(service)) expect(service.change((rows) => setState(rows, node, 'on')).ok).toBe(true) }
  /** A start of the browser over `dir` that holds the packet, with the follower on the record kept in `dir`. */
  function restart (dir: string): IntegrationsService {
    const service = start(dir)
    followNodeRow(service, IPFS_PACKET_ORIGIN, fileOwnedOffs(dir, () => {}), () => {})
    return service
  }

  it('leaves a node the person switched Off Off when the node row goes Off and On again', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    personSwitchesNodeOff(service)
    setPersonsRow(service, 'off')
    setPersonsRow(service, 'on')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    expect(hostOf(service)).toBeNull()
  })

  it('leaves it Off when a late packet arrives with the node row On', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    personSwitchesNodeOff(service)
    expect(service.uninstall(`${IPFS_PACKET_ORIGIN}#ipfs`).ok, 'the reader and its rows are gone').toBe(true)
    expect(personsRow(service)).toBeUndefined()
    installIpfsPacket(service)
    expect(personsRow(service), 'the late packet declares the row On').toBe('on')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    expect(hostOf(service)).toBeNull()
  })

  it('leaves it Off across a restart, whatever the node row does after', () => {
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    personSwitchesNodeOff(first)
    const next = restart(dir)
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    setPersonsRow(next, 'off')
    setPersonsRow(next, 'on')
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    expect(hostOf(next)).toBeNull()
  })

  it('puts back the rows it switched Off itself when the node row turns On, in the same run and after a restart', () => {
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    setPersonsRow(first, 'off')
    expect(nodeStates(first)).toEqual(['off', 'off', 'off'])
    setPersonsRow(first, 'on')
    expect(nodeStates(first), 'undone in the run').toEqual(['on', 'on', 'on'])
    setPersonsRow(first, 'off')
    const next = restart(dir)
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    setPersonsRow(next, 'ask')
    expect(nodeStates(next), 'undone after a restart, from the record').toEqual(['on', 'on', 'on'])
    expect(hostOf(next)).toMatchObject({ principal: PRINCIPAL, background: true })
  })

  it('puts back only its own row when the person switched the other one Off', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    const [first] = nodeRows(service)
    expect(service.change((rows) => setState(rows, first!, 'off')).ok).toBe(true)
    setPersonsRow(service, 'off')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    setPersonsRow(service, 'on')
    expect(nodeRows(service).map((node) => node.state)).toEqual(['off', 'on', 'on'])
  })

  it('leaves the node the person turns On again in Integrations as they set it, and forgets the rows it put back', () => {
    const dir = profile()
    const service = restart(dir)
    addNode(service)
    installIpfsPacket(service)
    setPersonsRow(service, 'off')
    setPersonsRow(service, 'on')
    personSwitchesNodeOff(service)
    personSwitchesNodeOn(service)
    expect(nodeStates(service)).toEqual(['on', 'on', 'on'])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8'))).toEqual({ version: 1, rows: [] })
    setPersonsRow(service, 'off')
    personSwitchesNodeOn(service)
    expect(nodeStates(service), 'the node row is Off, so the rows go Off again whoever turned them On').toEqual(['off', 'off', 'off'])
  })

  it('puts nothing back when the record cannot be read, so a node stays down rather than start against a choice', () => {
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    setPersonsRow(first, 'off')
    writeFileSync(join(dir, OWNED_OFFS_FILE), '{ not json', 'utf8')
    const next = restart(dir)
    setPersonsRow(next, 'on')
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
  })

  it('starts no host for node rows in Ask while the node row is Off, and puts them back to Ask when it is On again', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    for (const node of nodeRows(service)) expect(service.change((rows) => setState(rows, node, 'ask')).ok).toBe(true)
    expect(nodeStates(service)).toEqual(['ask', 'ask', 'ask'])
    expect(hostOf(service), 'an Ask row lets the node\'s page start').not.toBeNull()
    setPersonsRow(service, 'off')
    expect(nodeStates(service), 'the Ask rows are switched Off as the On ones are').toEqual(['off', 'off', 'off'])
    expect(hostOf(service), 'no host runs while the node row is Off').toBeNull()
    setPersonsRow(service, 'on')
    expect(nodeStates(service), 'each row is in the state it was in, not On').toEqual(['ask', 'ask', 'ask'])
    expect(hostOf(service)).not.toBeNull()
  })

  it('puts each row back to the state it was in, an Ask row and an On row side by side, after a restart as well', () => {
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    expect(first.change((rows) => setState(rows, nodeRows(first)[0]!, 'ask')).ok).toBe(true)
    expect(nodeStates(first)).toEqual(['ask', 'on', 'on'])
    setPersonsRow(first, 'off')
    expect(nodeStates(first)).toEqual(['off', 'off', 'off'])
    expect(hostOf(first)).toBeNull()
    const kept = (JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')) as { rows: Array<{ was: string }> }).rows.map((row) => row.was).sort()
    expect(kept, 'the record keeps the state of each row').toEqual(['ask', 'on', 'on'])
    const next = restart(dir)
    expect(hostOf(next)).toBeNull()
    setPersonsRow(next, 'on')
    expect(nodeStates(next)).toEqual(['ask', 'on', 'on'])
    expect(hostOf(next)).toMatchObject({ principal: PRINCIPAL, background: true })
  })

  it('leaves an Ask row the person switched Off Off, and one they turn to Ask while the node row is on as Ask', () => {
    const service = start()
    followNodeRow(service, IPFS_PACKET_ORIGIN, memoryOwnedOffs())
    addNode(service)
    installIpfsPacket(service)
    const [first] = nodeRows(service)
    expect(service.change((rows) => setState(rows, first!, 'ask')).ok).toBe(true)
    expect(service.change((rows) => setState(rows, nodeRows(service)[0]!, 'off')).ok).toBe(true)
    setPersonsRow(service, 'off')
    setPersonsRow(service, 'on')
    expect(nodeStates(service), 'only the row it switched Off itself is put back').toEqual(['off', 'on', 'on'])
    expect(service.change((rows) => setState(rows, nodeRows(service)[0]!, 'ask')).ok).toBe(true)
    expect(nodeStates(service)).toEqual(['ask', 'on', 'on'])
  })

  it('forgets the mark of a row that is gone, so a row that comes back is the person\'s and is never turned on on a mark from before', () => {
    // Premise: a mark says "this follower switched this row Off and it is still Off". A row that is not in the registry says nothing of that: it may come back from another install, Off by the person's choice.
    const dir = profile()
    const service = restart(dir)
    addNode(service)
    installIpfsPacket(service)
    setPersonsRow(service, 'off')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')).rows, 'every row is marked').toHaveLength(3)
    expect(service.uninstall(`${IPFS_PACKET_ORIGIN}#${IPFS_NODE_DECLARATION.id}`).ok, 'the node\'s integration is removed, or an update drops its rows').toBe(true)
    expect(nodeStates(service)).toEqual([])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')).rows, 'the marks went with the rows').toEqual([])
    setPersonsRow(service, 'on')
    addNode(service)
    personSwitchesNodeOff(service)
    expect(nodeStates(service), 'the person\'s Off stands: no mark of an earlier row turns it on').toEqual(['off', 'off', 'off'])
    expect(hostOf(service)).toBeNull()
    setPersonsRow(service, 'off')
    setPersonsRow(service, 'on')
    expect(nodeStates(service)).toEqual(['off', 'off', 'off'])
  })

  it('keeps its marks while the registry cannot be used, so the person\'s On is put back at the next start that can read it', () => {
    // Premise: a list that cannot be read gives no rows, which says nothing of the rows being gone; only a registry that was read and does not hold a row says the row is gone.
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    setPersonsRow(first, 'off')
    expect(nodeStates(first)).toEqual(['off', 'off', 'off'])
    const list = join(dir, INTEGRATIONS_DIR, INSTALLED_FILE)
    const readable = readFileSync(list)
    writeFileSync(list, '{ not json', 'utf8')
    const unusable = restart(dir)
    expect(unusable.blockedFiles(), 'the premise: the list is blocked, and the node\'s rows are not in the registry').toContain(INSTALLED_FILE)
    expect(nodeStates(unusable)).toEqual([])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')).rows, 'every mark stands').toHaveLength(3)
    writeFileSync(list, readable)
    const next = restart(dir)
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    setPersonsRow(next, 'on')
    expect(nodeStates(next), 'the rows it switched Off go back').toEqual(['on', 'on', 'on'])
  })

  it('keeps its marks while the node\'s rows are ones this build cannot read, with no file blocked, so the person\'s On is put back at the next start that reads them', () => {
    // Premise: a row this build keeps as the file has it (from a newer build, or past the cap) is absent from the registry while no file is blocked; nothing may be concluded from a row that is missing while the site's rows were not read whole.
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    setPersonsRow(first, 'off')
    expect(nodeStates(first)).toEqual(['off', 'off', 'off'])
    const list = join(dir, INTEGRATIONS_DIR, INSTALLED_FILE)
    const readable = readFileSync(list, 'utf8')
    const file = JSON.parse(readable) as { entries: Array<{ type?: string, declaration?: { id?: string } }> }
    for (const entry of file.entries) if (entry.declaration?.id === IPFS_NODE_DECLARATION.id) entry.type = 'teleport'
    writeFileSync(list, JSON.stringify(file), 'utf8')
    const unreadable = restart(dir)
    expect(unreadable.blockedFiles(), 'the premise: no file is blocked').toEqual([])
    expect(unreadable.holdsUnreadableId(`${IPFS_PACKET_ORIGIN}#${IPFS_NODE_DECLARATION.id}`), 'the premise: the registry keeps the node\'s row unread').toBe(true)
    expect(nodeStates(unreadable), 'the premise: the node\'s rows are not in the registry').toEqual([])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')).rows, 'every mark stands').toHaveLength(3)
    writeFileSync(list, readable, 'utf8')
    const next = restart(dir)
    expect(nodeStates(next)).toEqual(['off', 'off', 'off'])
    setPersonsRow(next, 'on')
    expect(nodeStates(next), 'the rows it switched Off go back').toEqual(['on', 'on', 'on'])
  })

  it('lets the marks of rows that are gone go while only an unrelated row of the site is unread, so rows added again and switched Off by the person stay Off', () => {
    // Premise: a row that is not in the registry is known to be gone unless a file is blocked or the row itself is held unread; an unrelated unread row of the same site says nothing of it.
    const dir = profile()
    const first = restart(dir)
    addNode(first)
    installIpfsPacket(first)
    setPersonsRow(first, 'off')
    expect(nodeStates(first)).toEqual(['off', 'off', 'off'])
    const list = join(dir, INTEGRATIONS_DIR, INSTALLED_FILE)
    const file = JSON.parse(readFileSync(list, 'utf8')) as { entries: unknown[] }
    file.entries.push({ id: `${IPFS_PACKET_ORIGIN}#future`, origin: IPFS_PACKET_ORIGIN, type: 'teleport' })
    writeFileSync(list, JSON.stringify(file), 'utf8')
    const service = restart(dir)
    expect(service.blockedFiles(), 'the premise: no file is blocked').toEqual([])
    expect(service.loadedWholeFor(IPFS_PACKET_ORIGIN), 'the premise: the site holds a row this build cannot read').toBe(false)
    expect(service.holdsUnreadableId(`${IPFS_PACKET_ORIGIN}#${IPFS_NODE_DECLARATION.id}`), 'the premise: it is not the node\'s').toBe(false)
    expect(service.uninstall(`${IPFS_PACKET_ORIGIN}#${IPFS_NODE_DECLARATION.id}`).ok).toBe(true)
    expect(nodeStates(service)).toEqual([])
    expect(JSON.parse(readFileSync(join(dir, OWNED_OFFS_FILE), 'utf8')).rows, 'the marks went with the rows').toEqual([])
    setPersonsRow(service, 'on')
    addNode(service)
    personSwitchesNodeOff(service)
    setPersonsRow(service, 'off')
    setPersonsRow(service, 'on')
    expect(nodeStates(service), 'the person\'s Off stands').toEqual(['off', 'off', 'off'])
    expect(hostOf(service)).toBeNull()
  })

  it('reads the record as it was written, with the state each row was in, and a file that holds anything else as nothing', () => {
    // Premise: the file keeps what it is handed and judges no row; which marks stand is the follower's rule (a mark of a row that is gone is dropped, above).

    const dir = profile()
    const warned: string[] = []
    const owned = fileOwnedOffs(dir, (message) => { warned.push(message) })
    expect(owned.read(), 'no file yet').toEqual([])
    owned.write([{ name: 'IPFS_0_1\nhttps://x.example#ipfs-node', was: 'ask' }])
    expect(fileOwnedOffs(dir).read()).toEqual([{ name: 'IPFS_0_1\nhttps://x.example#ipfs-node', was: 'ask' }])
    writeFileSync(join(dir, OWNED_OFFS_FILE), JSON.stringify({ version: 1, rows: [{ name: 'ok', was: 'on' }, { name: 'idle', was: 'idle' }, { name: 7, was: 'on' }, 'plain', null, { a: 1 }] }), 'utf8')
    expect(fileOwnedOffs(dir).read()).toEqual([{ name: 'ok', was: 'on' }])
    writeFileSync(join(dir, OWNED_OFFS_FILE), '[]', 'utf8')
    expect(fileOwnedOffs(dir).read()).toEqual([])
    expect(warned).toEqual([])
  })
})
