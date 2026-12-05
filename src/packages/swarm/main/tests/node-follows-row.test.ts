// The Swarm node's page is started by the browser whenever one of its rows lets a host run (`runsHost`: any state but Off) and it was given Background execution, and a call of its code
// from a site reaches it through the rows that are on. So the node runs only while the person's Swarm row (the one of "Load sites from" that reads Swarm through the node) is not Off if
// the node's rows follow that row. These read the page's start from the rule the browser uses (`installedHostSpec`) and the providers of the node's code from the rows the router walks
// (`createRegistryProviders`), over a registry with the real rows of the package.
import { describe, expect, it } from 'vitest'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { integrationRuns } from '../../../../main/integration-host/integration-off.js'
import { setState } from '../../../../integrations/registry-edit.js'
import type { LoaderStorage } from '../../../../loader/index.js'
import { BACKGROUND_GRANT_ID } from '../../../../standards/risk-table.js'
import { installedHostSpec } from '../../../../main/integration-host/installed-host-spec.js'
import { loadOrderOf } from '../../../../main/integrations/builtins/loading.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import type { IntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { grantFor, installed, nodeDeclaration, profile } from '../../../../main/integrations/tests/support.js'
import { originOf } from '../../../../main/preinstalled/snapshot.js'
import { createRegistryProviders } from '../../../../main/standards/registry-providers.js'
import type { CodeProvider } from '../../../../main/standards/standard-router.js'
import { SWARM_NODE_DECLARATION, SWARM_NODE_ID, SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../integration/declaration.js'
import { SWARM_PACKET } from '../../listing.js'
import { followNodeRow } from '../node-follows-row.js'
import type { NodeRowRegistry } from '../node-follows-row.js'

const ORIGIN = originOf(SWARM_PACKET)
const BUNDLES = {} as unknown as LoaderStorage
const PRINCIPAL = integrationPrincipal(ORIGIN, SWARM_NODE_ID)!
const SWARM_ROW = `${ORIGIN}#swarm@bzz`
/** The record the install leaves for the node's page: its own grant and Background execution, which the question draws on and a pre-installed packet is answered as drawn. */
const GRANT = grantFor(SWARM_NODE_DECLARATION, ORIGIN, { bundleHash: 'b'.repeat(64), grants: [{ id: 'network-node', risk: 8, optional: false, on: true }, { id: BACKGROUND_GRANT_ID, risk: 3, optional: true, on: true }] })

const start = (dir = profile()): IntegrationsService => createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
/** The node's integration added as the install adds it: a row for each code it answers. */
const addNode = (service: IntegrationsService): void => {
  for (const code of SWARM_NODE_DECLARATION.codes) expect(service.install(installed(SWARM_NODE_DECLARATION, code, ORIGIN)).ok).toBe(true)
}
/** The reader's two rows as the install adds them: the scheme's and the "Load sites from" row. */
const addReader = (service: IntegrationsService): void => {
  for (const input of [installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN, { row: { record: SWARM_RECORD } })]) expect(service.install(input).ok).toBe(true)
}
const addPacket = (service: IntegrationsService): void => { addNode(service); addReader(service) }
/** The host the browser would start for the node's page now, or null: what starts at the browser's start and what a switch puts to sleep. */
const hostOf = (service: IntegrationsService): ReturnType<typeof installedHostSpec> =>
  installedHostSpec({ entries: () => service.entries(), grants: { get: (asked: string) => asked === PRINCIPAL ? GRANT : undefined } } as unknown as Parameters<typeof installedHostSpec>[0], BUNDLES, PRINCIPAL, () => [], true)
const isNodeRow = (entry: { readonly type: string, readonly declaration?: { readonly id: string } }): boolean => entry.type === 'network-node' && entry.declaration?.id === SWARM_NODE_ID
const nodeStates = (service: IntegrationsService): string[] => service.entries().filter(isNodeRow).map((entry) => entry.state)
const personsRow = (service: IntegrationsService): string | undefined => loadOrderOf(service.entries()).find((row) => row.id === SWARM_ROW)?.mode
const setPersonsRow = (service: IntegrationsService, mode: 'on' | 'ask' | 'off'): void => { expect(service.change((rows) => setState(rows, { id: SWARM_ROW, key: 'bzz' }, mode)).ok).toBe(true) }
/** The providers a call of the node's code walks: the rows that are on, each answered by a provider the node's page would give. */
const answeringFor = (service: IntegrationsService, code: string): readonly CodeProvider[] => {
  const page = (id: string): CodeProvider => ({ id, name: 'Swarm node', where: 'this computer', codes: [code], call: async () => ({}) })
  return createRegistryProviders({ integrations: service, held: () => [], coreFor: () => [], hosted: (entry) => entry.principal === PRINCIPAL ? page(entry.id) : undefined }).providersFor(code)
}

describe('the Swarm node runs only while the person\'s Swarm row is not Off', () => {
  it('control: with nothing following the row, a packet whose Swarm row is Off still has a host to start and a node answering the code', () => {
    const service = start()
    addPacket(service)
    setPersonsRow(service, 'off')
    expect(hostOf(service)).toMatchObject({ principal: PRINCIPAL, background: true })
    expect(answeringFor(service, 'SWARM_0_1')).toHaveLength(1)
  })

  it('starts no page and answers no call for a row that is Off, whichever of the package\'s rows arrives first', () => {
    for (const order of ['node first', 'reader first'] as const) {
      const service = start()
      followNodeRow(service, ORIGIN)
      const seen: boolean[] = []
      service.onChange(() => { seen.push(hostOf(service) !== null && personsRow(service) === 'off') })
      if (order === 'node first') addNode(service); else addReader(service)
      expect(hostOf(service), `${order}: the node's rows are in and the person's row is not`).toBeNull()
      if (order === 'node first') addReader(service); else addNode(service)
      expect(personsRow(service)).toBe('on')
      expect(hostOf(service), `${order}: both are in and the row is as the package declares it`).toMatchObject({ background: true })
      setPersonsRow(service, 'off')
      expect(hostOf(service), `${order}: the person turned the row Off`).toBeNull()
      expect(nodeStates(service)).toEqual(['off', 'off'])
      expect(answeringFor(service, 'SWARM_0_1'), `${order}: a call of the node's code from an app with the grant`).toEqual([])
      expect(answeringFor(service, 'SWARM_0_2')).toEqual([])
      expect(integrationRuns(service.entries(), PRINCIPAL, false), `${order}: the doors that answer the node's network and secrets`).toBe(false)
      expect(seen.filter(Boolean), `${order}: no reader of the registry saw a host to start for a row that is Off`).toEqual([])
    }
  })

  it('puts a node that runs to sleep when the person turns the row Off, and wakes it when they turn it On or Ask', () => {
    const service = start()
    followNodeRow(service, ORIGIN)
    addPacket(service)
    expect(hostOf(service), 'the row is On: answered as before').toMatchObject({ principal: PRINCIPAL, background: true })
    expect(answeringFor(service, 'SWARM_0_1')).toHaveLength(1)
    setPersonsRow(service, 'off')
    expect(hostOf(service), 'its row is Off').toBeNull()
    expect(answeringFor(service, 'SWARM_0_1')).toEqual([])
    setPersonsRow(service, 'ask')
    expect(hostOf(service), 'Ask lets the person say yes to a load, which needs the node').toMatchObject({ background: true })
    setPersonsRow(service, 'off')
    expect(hostOf(service)).toBeNull()
    setPersonsRow(service, 'on')
    expect(hostOf(service)).toMatchObject({ background: true })
    expect(answeringFor(service, 'SWARM_0_1')).toHaveLength(1)
  })

  it('stops a node whose row is Ask as well: an Ask row of the node runs a host too', () => {
    const service = start()
    followNodeRow(service, ORIGIN)
    addPacket(service)
    for (const node of service.entries().filter(isNodeRow)) expect(service.change((rows) => setState(rows, node, 'ask')).ok).toBe(true)
    expect(hostOf(service), 'an Ask row of the node lets its host run').not.toBeNull()
    setPersonsRow(service, 'off')
    expect(nodeStates(service)).toEqual(['off', 'off'])
    expect(hostOf(service)).toBeNull()
  })

  it('starts nothing at the start of a profile whose earlier run left the node On beside a Swarm row that is Off', () => {
    const dir = profile()
    const before = start(dir)
    addPacket(before)
    setPersonsRow(before, 'off')
    expect(nodeStates(before), 'what the profile held with nothing following the row').toEqual(['on', 'on'])
    const next = start(dir)
    expect(hostOf(next)).not.toBeNull()
    followNodeRow(next, ORIGIN)
    expect(hostOf(next)).toBeNull()
    expect(nodeStates(next)).toEqual(['off', 'off'])
    expect(nodeStates(start(dir)), 'the kept rows are Off, so a later start with the follower has nothing to change').toEqual(['off', 'off'])
  })

  it('keeps off a node the person switched off in Integrations while the Swarm row is on, and puts the rows back Off when they switch them on while the Swarm row is Off', () => {
    const service = start()
    followNodeRow(service, ORIGIN)
    addPacket(service)
    for (const node of service.entries().filter(isNodeRow)) expect(service.change((rows) => setState(rows, node, 'off')).ok).toBe(true)
    expect(service.install(installed(nodeDeclaration('other', ['BTC_NET_0_1']), 'BTC_NET_0_1', 'https://other.example')).ok).toBe(true)
    expect(hostOf(service), 'the person\'s switch stands while the Swarm row stays on').toBeNull()
    setPersonsRow(service, 'off')
    for (const node of service.entries().filter(isNodeRow)) service.change((rows) => setState(rows, node, 'on'))
    expect(hostOf(service), 'the Swarm row is Off, so the rows are put back Off').toBeNull()
    expect(answeringFor(service, 'SWARM_0_1')).toEqual([])
  })

  it('does not make the node another integration answers for the same code idle when the Swarm row is turned on', () => {
    const service = start()
    followNodeRow(service, ORIGIN)
    addPacket(service)
    setPersonsRow(service, 'off')
    expect(service.install(installed(nodeDeclaration('theirs', ['SWARM_0_1']), 'SWARM_0_1', 'https://other.example')).ok).toBe(true)
    const own = service.entries().find((entry) => entry.type === 'network-node' && entry.key === 'SWARM_0_1' && entry.declaration?.id === 'theirs')
    expect(own).toBeDefined()
    expect(service.change((rows) => setState(rows, own!, 'on')).ok).toBe(true)
    setPersonsRow(service, 'on')
    const states = (key: string): string[] => service.entries().filter((entry) => entry.type === 'network-node' && entry.key === key).map((entry) => `${entry.declaration?.id ?? ''}:${entry.state}`)
    expect(states('SWARM_0_1')).toEqual(expect.arrayContaining(['theirs:on', 'swarm-node:off']))
    expect(states('SWARM_0_2')).toEqual(['swarm-node:on'])
  })

  it('never touches the rows of another integration, and says why it switched the node', () => {
    const service = start()
    const lines: string[] = []
    followNodeRow(service, ORIGIN, (message) => { lines.push(message) })
    addPacket(service)
    expect(service.install(installed(nodeDeclaration('theirs', ['SWARM_0_1']), 'SWARM_0_1', 'https://other.example')).ok).toBe(true)
    const theirs = (): string[] => service.entries().filter((entry) => entry.declaration?.id === 'theirs').map((entry) => entry.state)
    const before = theirs()
    expect(before).toEqual(['on'])
    setPersonsRow(service, 'off')
    expect(nodeStates(service)).toEqual(['off', 'off'])
    expect(theirs(), 'another integration\'s node row stands as the person left it').toEqual(before)
    expect(lines.some((line) => /Swarm row is Off/u.test(line)), 'the reason of the switch is in the log for the report').toBe(true)
  })

  it('says once why when the registry cannot keep the change, and leaves the rows as they are', () => {
    const service = start()
    addPacket(service)
    setPersonsRow(service, 'off')
    const listeners: Array<() => void> = []
    const messages: string[] = []
    const refusing: NodeRowRegistry = { entries: () => service.entries(), change: () => ({ ok: false, reason: 'not-saved' }), onChange: (listener) => { listeners.push(listener); return () => {} } }
    followNodeRow(refusing, ORIGIN, (message) => { messages.push(message) })
    for (const listener of listeners) listener()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('not-saved')
  })
})
