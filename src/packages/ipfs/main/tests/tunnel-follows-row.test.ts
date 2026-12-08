// The row that reads for a website on a tunnel reads the public gateways for a call a site's code makes, and a gateway learns which content a call reads even through the tunnel. The code call has
// no page to ask the person on, so the row follows the person's gateways row: it is on only while that row is On, and an Ask counts as Off. These read the providers of `IPFS_0_1` from the rows
// the router walks (`createRegistryProviders`), over a registry with the real rows of the package: a row that is not On answers nothing, so a tab on a tunnel reads nothing from IPFS.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { WebContents } from 'electron'
import { integrationPrincipal } from '../../../../broker/policy/principal.js'
import { setState } from '../../../../integrations/registry-edit.js'
import { inStepRefusal } from '../../../../main/integrations/in-step-rows.js'
import { integrationsDomain } from '../../../../main/integrations/integrations-domain.js'
import { createIntegrationsService } from '../../../../main/integrations/integrations-service.js'
import type { IntegrationsService } from '../../../../main/integrations/integrations-service.js'
import { IPFS_GATEWAYS_ROW, IPFS_NODE_ROW, IPFS_PACKET_ORIGIN, installIpfsPacket } from '../../../../main/integrations/tests/ipfs-packet.test-helpers.js'
import { installed, nodeDeclaration, profile } from '../../../../main/integrations/tests/support.js'
import { createRegistryProviders } from '../../../../main/standards/registry-providers.js'
import type { CodeProvider } from '../../../../main/standards/standard-router.js'
import { IPFS_NODE_DECLARATION } from '../../node/declaration.js'
import { IPFS_TUNNEL_DECLARATION, IPFS_TUNNEL_DECLARATION_ID, TUNNEL_CODE } from '../../tunnel/declaration.js'
import { OWNED_OFFS_FILE, TUNNEL_OWNED_OFFS_FILE, fileOwnedOffs, followIpfsRows, followNodeRow, followTunnelRow, memoryOwnedOffs, tunnelFollowSpec } from '../node-follows-row.js'
import type { NodeRowRegistry } from '../node-follows-row.js'

const TUNNEL_PRINCIPAL = integrationPrincipal(IPFS_PACKET_ORIGIN, IPFS_TUNNEL_DECLARATION_ID)!

const start = (dir = profile()): IntegrationsService => createIntegrationsService({ userData: dir, privateSession: false, log: () => {} })
/** The node's rows and the tunnel reads' row as the install adds them: a row for each code a declaration answers. */
const addNode = (service: IntegrationsService): void => {
  for (const code of IPFS_NODE_DECLARATION.codes) expect(service.install(installed(IPFS_NODE_DECLARATION, code, IPFS_PACKET_ORIGIN)).ok).toBe(true)
}
const addTunnel = (service: IntegrationsService): void => {
  for (const code of IPFS_TUNNEL_DECLARATION.codes) expect(service.install(installed(IPFS_TUNNEL_DECLARATION, code, IPFS_PACKET_ORIGIN)).ok).toBe(true)
}
const isTunnelRow = (entry: { readonly type: string, readonly declaration?: { readonly id: string } }): boolean => entry.type === 'network-node' && entry.declaration?.id === IPFS_TUNNEL_DECLARATION_ID
const tunnelStates = (service: IntegrationsService): string[] => service.entries().filter(isTunnelRow).map((entry) => entry.state)
const nodeStates = (service: IntegrationsService): string[] => service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id).map((entry) => `${entry.key}:${entry.state}`)
const setRow = (service: IntegrationsService, id: string, key: string, mode: 'on' | 'ask' | 'off'): void => { expect(service.change((rows) => setState(rows, { id, key }, mode)).ok).toBe(true) }
const setGateways = (service: IntegrationsService, mode: 'on' | 'ask' | 'off'): void => { setRow(service, IPFS_GATEWAYS_ROW, 'ipfs', mode) }
/** The providers a call of `IPFS_0_1` walks: the rows that are On, each answered by the provider the tunnel reads' page would give. */
const answering = (service: IntegrationsService): readonly CodeProvider[] => {
  const page = (id: string): CodeProvider => ({ id, name: 'Tunnel reads', where: 'this computer', codes: [TUNNEL_CODE], call: async () => ({}) })
  return createRegistryProviders({ integrations: service, held: () => [], coreFor: () => [], hosted: (entry) => entry.principal === TUNNEL_PRINCIPAL ? page(entry.id) : undefined }).providersFor(TUNNEL_CODE)
}
const readerOf = (service: IntegrationsService) => service.entries().find((entry) => entry.type === 'protocol' && entry.key === 'ipfs' && entry.origin === IPFS_PACKET_ORIGIN)!

describe('the row that reads for a website on a tunnel follows the gateways row', () => {
  it('is Off and answers no call of IPFS_0_1 while the gateways row is Ask, as a fresh profile has it, whichever of the package\'s rows arrives first', () => {
    for (const order of ['tunnel first', 'reader first'] as const) {
      const service = start()
      followTunnelRow(service, IPFS_PACKET_ORIGIN)
      const seen: number[] = []
      service.onChange(() => { seen.push(answering(service).length) })
      if (order === 'tunnel first') addTunnel(service); else installIpfsPacket(service)
      if (order === 'tunnel first') installIpfsPacket(service); else addTunnel(service)
      expect(service.entries().find((entry) => entry.id === IPFS_GATEWAYS_ROW)?.state, `${order}: the package declares the gateways row on Ask`).toBe('ask')
      expect(tunnelStates(service)).toEqual(['off'])
      expect(answering(service), `${order}: a site's read on a tunnel has nothing to ask`).toEqual([])
      expect(seen.filter((count) => count > 0), `${order}: no reader of the registry saw the row answer while the gateways were not On`).toEqual([])
    }
  })

  it('is Off with the gateways row Off, and On while it is On, as the person turns it: an Ask counts as Off', () => {
    const service = start()
    followTunnelRow(service, IPFS_PACKET_ORIGIN)
    addTunnel(service)
    installIpfsPacket(service)
    setGateways(service, 'on')
    expect(tunnelStates(service)).toEqual(['on'])
    expect(answering(service)).toHaveLength(1)
    setGateways(service, 'off')
    expect(tunnelStates(service)).toEqual(['off'])
    expect(answering(service), 'a call that serves a tunnel finds no provider, so the page is told it is unavailable').toEqual([])
    setGateways(service, 'on')
    expect(tunnelStates(service), 'brought back with the gateways row').toEqual(['on'])
    expect(answering(service)).toHaveLength(1)
    setGateways(service, 'ask')
    expect(tunnelStates(service), 'a code call has no page to ask on').toEqual(['off'])
    expect(answering(service)).toEqual([])
  })

  it('leaves a row the person switched Off Off when the gateways row turns On, in the same run and after a restart', () => {
    const dir = profile()
    const restart = (): IntegrationsService => {
      const service = start(dir)
      followTunnelRow(service, IPFS_PACKET_ORIGIN, fileOwnedOffs(dir, () => {}, TUNNEL_OWNED_OFFS_FILE), () => {})
      return service
    }
    const first = restart()
    addTunnel(first)
    installIpfsPacket(first)
    setGateways(first, 'on')
    for (const row of first.entries().filter(isTunnelRow)) expect(first.change((rows) => setState(rows, row, 'off')).ok).toBe(true)
    setGateways(first, 'off')
    setGateways(first, 'on')
    expect(tunnelStates(first), 'the person\'s Off stands').toEqual(['off'])
    const next = restart()
    expect(tunnelStates(next)).toEqual(['off'])
    setGateways(next, 'off')
    setGateways(next, 'on')
    expect(tunnelStates(next), 'and after a restart').toEqual(['off'])
    expect(answering(next)).toEqual([])
  })

  it('puts back only the row it switched Off itself, to the state it was in, after a restart too', () => {
    const dir = profile()
    const restart = (): IntegrationsService => {
      const service = start(dir)
      followTunnelRow(service, IPFS_PACKET_ORIGIN, fileOwnedOffs(dir, () => {}, TUNNEL_OWNED_OFFS_FILE), () => {})
      return service
    }
    const first = restart()
    addTunnel(first)
    installIpfsPacket(first)
    setGateways(first, 'on')
    for (const row of first.entries().filter(isTunnelRow)) expect(first.change((rows) => setState(rows, row, 'ask')).ok).toBe(true)
    setGateways(first, 'off')
    expect(tunnelStates(first)).toEqual(['off'])
    const next = restart()
    expect(tunnelStates(next), 'the record is read again').toEqual(['off'])
    setGateways(next, 'on')
    expect(tunnelStates(next), 'back to the Ask it was in').toEqual(['ask'])
  })

  it('is Off while nothing reads the gateways row: the package\'s ipfs row switched Off alone', () => {
    const service = start()
    followTunnelRow(service, IPFS_PACKET_ORIGIN)
    addTunnel(service)
    installIpfsPacket(service)
    setGateways(service, 'on')
    expect(tunnelStates(service)).toEqual(['on'])
    setRow(service, readerOf(service).id, 'ipfs', 'off')
    expect(service.entries().find((entry) => entry.id === IPFS_GATEWAYS_ROW)?.state, 'the person\'s row is as it was').toBe('on')
    expect(tunnelStates(service)).toEqual(['off'])
    setRow(service, readerOf(service).id, 'ipfs', 'on')
    expect(tunnelStates(service)).toEqual(['on'])
  })

  it('says once why when the registry cannot keep the change, and names the rows and the row', () => {
    const service = start()
    addTunnel(service)
    installIpfsPacket(service)
    setGateways(service, 'on')
    const listeners: Array<() => void> = []
    const messages: string[] = []
    const refusing: NodeRowRegistry = { entries: () => service.entries(), revocationOf: () => undefined, blockedFiles: () => [], holdsUnreadableId: () => false, inStep: service.inStep, change: () => ({ ok: false, reason: 'not-saved' }), onChange: (listener) => { listeners.push(listener); return () => {} } }
    followTunnelRow(refusing, IPFS_PACKET_ORIGIN, memoryOwnedOffs(), (message) => { messages.push(message) })
    setGateways(service, 'off')
    for (const listener of listeners) listener()
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('not-saved')
    expect(messages[0]).toContain('the gateways row')
  })
})

describe('the node\'s rows and the tunnel reads\' row follow their own rows and do not hold each other', () => {
  it('puts the node\'s rows back when the node row turns On, whatever the tunnel reads\' row does: the reads for a tunnel answer no call off one, so they never stand in for the node', () => {
    const service = start()
    followIpfsRows(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    addTunnel(service)
    installIpfsPacket(service)
    setGateways(service, 'on')
    expect(tunnelStates(service)).toEqual(['on'])
    expect(nodeStates(service)).toEqual(['IPFS_0_1:on', 'IPFS_0_2:on', 'IPFS_0_3:on'])
    setRow(service, IPFS_NODE_ROW, 'ipfs', 'off')
    expect(nodeStates(service)).toEqual(['IPFS_0_1:off', 'IPFS_0_2:off', 'IPFS_0_3:off'])
    expect(tunnelStates(service), 'the gateways row is still On').toEqual(['on'])
    setRow(service, IPFS_NODE_ROW, 'ipfs', 'on')
    expect(nodeStates(service), 'the node row is On again').toEqual(['IPFS_0_1:on', 'IPFS_0_2:on', 'IPFS_0_3:on'])
  })

  it('still lets a node of another integration that the person turned On keep the node\'s row idle', () => {
    const service = start()
    followIpfsRows(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    addTunnel(service)
    installIpfsPacket(service)
    setRow(service, IPFS_NODE_ROW, 'ipfs', 'off')
    expect(service.install(installed(nodeDeclaration('theirs', ['IPFS_0_1']), 'IPFS_0_1', 'https://other.example')).ok).toBe(true)
    const theirs = service.entries().find((entry) => entry.type === 'network-node' && entry.declaration?.id === 'theirs')!
    expect(service.change((rows) => setState(rows, theirs, 'on')).ok).toBe(true)
    setRow(service, IPFS_NODE_ROW, 'ipfs', 'on')
    expect(nodeStates(service)).toEqual(['IPFS_0_1:off', 'IPFS_0_2:on', 'IPFS_0_3:on'])
  })

  it('keeps each follower\'s record in a file of its own, and none for a private window', () => {
    const dir = profile()
    const service = start(dir)
    followIpfsRows(service, IPFS_PACKET_ORIGIN, dir, () => {})
    addNode(service)
    addTunnel(service)
    installIpfsPacket(service)
    setRow(service, IPFS_NODE_ROW, 'ipfs', 'off')
    const rowsOf = (file: string): string[] => (JSON.parse(readFileSync(join(dir, file), 'utf8')) as { rows: Array<{ name: string }> }).rows.map((row) => row.name)
    expect(rowsOf(OWNED_OFFS_FILE).every((name) => name.includes('ipfs-node') || name.includes('IPFS_0_')), 'the node\'s record holds the node\'s rows').toBe(true)
    expect(rowsOf(TUNNEL_OWNED_OFFS_FILE), 'the tunnel\'s record holds the one row it switched Off').toHaveLength(1)
    expect(rowsOf(TUNNEL_OWNED_OFFS_FILE)[0]).toContain(IPFS_TUNNEL_DECLARATION_ID)
    expect(rowsOf(OWNED_OFFS_FILE).some((name) => name.includes(IPFS_TUNNEL_DECLARATION_ID))).toBe(false)

    const privateDir = profile()
    const copy = start(privateDir)
    followIpfsRows(copy, IPFS_PACKET_ORIGIN, undefined, () => {})
    addTunnel(copy)
    installIpfsPacket(copy)
    expect(tunnelStates(copy), 'a private window follows the row too').toEqual(['off'])
    expect(existsSync(join(privateDir, TUNNEL_OWNED_OFFS_FILE)), 'and writes nothing of its record to the profile').toBe(false)
  })

  it('puts nothing back when the record cannot be read, so the tunnel reads stay down rather than read against a choice', () => {
    const dir = profile()
    const first = start(dir)
    followIpfsRows(first, IPFS_PACKET_ORIGIN, dir, () => {})
    addTunnel(first)
    installIpfsPacket(first)
    expect(tunnelStates(first)).toEqual(['off'])
    writeFileSync(join(dir, TUNNEL_OWNED_OFFS_FILE), '{ not json', 'utf8')
    const next = start(dir)
    followIpfsRows(next, IPFS_PACKET_ORIGIN, dir, () => {})
    setGateways(next, 'on')
    expect(tunnelStates(next)).toEqual(['off'])
  })
})

describe('the row that reads for a website on a tunnel is switched by the gateways row alone', () => {
  const GATEWAYS_WORDS = 'the gateways row of Load sites from'
  const tunnelRowOf = (service: IntegrationsService) => service.entries().find(isTunnelRow)!
  const nodeRowsOf = (service: IntegrationsService) => service.entries().filter((entry) => entry.type === 'network-node' && entry.declaration?.id === IPFS_NODE_DECLARATION.id)
  const ask = (service: IntegrationsService) => {
    const domain = integrationsDomain({ service, modules: [] })
    return async (command: unknown): Promise<unknown> => await domain.handle(command, { page: 'settings' as const, contents: {} as WebContents })
  }

  it('names the gateways row as the row it follows and keeps no other row of the package from the person\'s switch', () => {
    const service = start()
    expect(tunnelFollowSpec(IPFS_PACKET_ORIGIN).inStepWith).toBe(GATEWAYS_WORDS)
    followIpfsRows(service, IPFS_PACKET_ORIGIN)
    addNode(service)
    addTunnel(service)
    installIpfsPacket(service)
    expect(service.inStep.wordsOf(tunnelRowOf(service))).toBe(GATEWAYS_WORDS)
    for (const node of nodeRowsOf(service)) expect(service.inStep.wordsOf(node), `${node.key}: the node's own rows keep their switch`).toBeUndefined()
    expect(service.inStep.wordsOf(readerOf(service)), 'the reader\'s own row too').toBeUndefined()
  })

  it('claims the row only while the follower runs, and the node\'s follower claims nothing', () => {
    const service = start()
    addNode(service)
    addTunnel(service)
    installIpfsPacket(service)
    const stopNode = followNodeRow(service, IPFS_PACKET_ORIGIN)
    expect(service.inStep.wordsOf(tunnelRowOf(service))).toBeUndefined()
    for (const node of nodeRowsOf(service)) expect(service.inStep.wordsOf(node)).toBeUndefined()
    const stop = followTunnelRow(service, IPFS_PACKET_ORIGIN)
    expect(service.inStep.wordsOf(tunnelRowOf(service))).toBe(GATEWAYS_WORDS)
    stop()
    expect(service.inStep.wordsOf(tunnelRowOf(service))).toBeUndefined()
    stopNode()
  })

  it('refuses the person\'s request to switch it, with the words that name the gateways row, and the follower still keeps it as the gateways row says', async () => {
    const service = start()
    followTunnelRow(service, IPFS_PACKET_ORIGIN)
    addTunnel(service)
    installIpfsPacket(service)
    const row = tunnelRowOf(service)
    expect(row.state).toBe('off')
    expect(await ask(service)({ type: 'setState', id: row.id, key: row.key, state: 'on' })).toEqual({ ok: false, reason: 'in-step', detail: inStepRefusal(GATEWAYS_WORDS) })
    expect(tunnelStates(service), 'the person asked for On while the gateways row is not On').toEqual(['off'])
    setGateways(service, 'on')
    expect(tunnelStates(service)).toEqual(['on'])
    expect(await ask(service)({ type: 'setState', id: row.id, key: row.key, state: 'off' })).toMatchObject({ ok: false, reason: 'in-step' })
    expect(tunnelStates(service), 'and the other way').toEqual(['on'])
  })

  it('is listed with the words of the gateways row, and the row it follows with none', async () => {
    const service = start()
    followTunnelRow(service, IPFS_PACKET_ORIGIN)
    addTunnel(service)
    installIpfsPacket(service)
    const list = await ask(service)({ type: 'list' }) as { rows: Array<{ id: string, followsRow?: string }> }
    expect(list.rows.filter((row) => row.followsRow !== undefined).map((row) => [row.id, row.followsRow])).toEqual([[tunnelRowOf(service).id, GATEWAYS_WORDS]])
  })
})
