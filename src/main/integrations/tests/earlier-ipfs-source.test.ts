// What a person's choice of public gateways in Settings (`web3.ipfsSource`, an earlier build's one-choice IPFS source) means once the IPFS package's rows took over: the node row Off and the
// gateways row On, once, unless the settings file held an order of its own, and never over a row the person has Off. Real registry and the real listing of the IPFS package; the
// settings store is a map of the keys it still holds.
import { describe, expect, it } from 'vitest'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { ipfsSourceOf } from '../../../protocols/resolution/load-order.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { originOf } from '../../preinstalled/snapshot.js'
import { asEarlierRows, loadOrderOf } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { migrateCarriedSettings } from '../migrate-carried-settings.js'
import { migrateLoadOrder } from '../migrate-load-order.js'
import { builtIn, installed, profile } from './support.js'

const ORIGIN = originOf(IPFS_PACKET)
const CARRIES = rowCarriesOf([IPFS_PACKET])
const NODE = `${ORIGIN}#ipfs@ipfs.node`
const GATEWAYS = `${ORIGIN}#ipfs@ipfs.gateways`
const SOURCE = 'web3.ipfsSource'
const NOW = [builtIn('load-owner', 'data-gathering', 'contenthash', { state: 'on', position: 0 }), builtIn('load-https', 'data-gathering', 'https', { state: 'on', position: 1 })]

/** The settings file's retired keys, as the store holds them. */
function retired (initial: Record<string, unknown>): { readonly kept: Map<string, unknown>, readonly retiredValue: (key: string) => unknown, readonly dropRetired: (key: string) => void } {
  const kept = new Map(Object.entries(initial))
  return { kept, retiredValue: (key) => kept.get(key), dropRetired: (key) => { kept.delete(key) } }
}

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const modes = (service: IntegrationsService): Record<string, string> => Object.fromEntries(loadOrderOf(service.entries()).filter((row) => row.id === NODE || row.id === GATEWAYS).map((row) => [row.id === NODE ? 'node' : 'gateways', row.mode]))
const orderOf = (service: IntegrationsService): string[] => loadOrderOf(service.entries()).map((row) => row.id)
const addPacket = (service: IntegrationsService): void => {
  for (const input of [installed(IPFS_DECLARATION, 'ipfs', ORIGIN), ...declaredRowsOf(IPFS_DECLARATION).map((facts) => installed(IPFS_DECLARATION, facts.record, ORIGIN, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))]) expect(service.install(input).ok).toBe(true)
}
/** A profile at its first start of this build: the packet is added and its rows hold the modes the declaration gives them. */
function started (dir = profile()): IntegrationsService {
  const service = open(dir)
  service.seedBuiltIns(NOW)
  addPacket(service)
  return service
}

describe('the IPFS source of an earlier build, carried into the IPFS package\'s rows', () => {
  it('names the setting beside each row, and the value it reads', () => {
    expect(CARRIES.map((carry) => [carry.to, carry.setting])).toEqual([
      [NODE, { key: SOURCE, when: 'gateways', mode: 'off', yieldsToOrder: true }],
      [GATEWAYS, { key: SOURCE, when: 'gateways', mode: 'on', yieldsToOrder: true }]
    ])
  })

  it('gives a person who chose the gateways, and has no order of their own, the node Off and the gateways On, once', () => {
    const dir = profile()
    const settings = retired({ [SOURCE]: 'gateways' })
    const first = started(dir)
    expect(modes(first), 'the declaration says what the rows start as').toEqual({ node: 'on', gateways: 'ask' })
    const before = orderOf(first)
    expect(migrateCarriedSettings({ service: first, settings, carries: CARRIES })).toBe(2)
    expect(modes(first)).toEqual({ node: 'off', gateways: 'on' })
    expect(orderOf(first), 'no row moved').toEqual(before)
    expect(ipfsSourceOf(asEarlierRows(loadOrderOf(first.entries()), CARRIES))).toBe('gateways')
    expect(settings.kept.has(SOURCE), 'the setting leaves the file once the registry kept the rows').toBe(false)
    expect(migrateCarriedSettings({ service: first, settings, carries: CARRIES }), 'nothing left to carry').toBe(0)
    expect(first.change((rows) => setState(rows, { id: NODE, key: 'ipfs' }, 'on')).ok).toBe(true)
    const later = open(dir)
    later.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service: later, settings, carries: CARRIES })).toBe(0)
    expect(modes(later).node, 'what the person set afterwards stands').toBe('on')
  })

  it('reads a source that was the node, or is not one this build knows, as nothing to give, and lets the setting go', () => {
    for (const value of ['node', 'pigeons', 7]) {
      const settings = retired({ [SOURCE]: value })
      const service = started()
      expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(0)
      expect(modes(service)).toEqual({ node: 'on', gateways: 'ask' })
      expect(settings.kept.has(SOURCE)).toBe(false)
    }
  })

  it('never raises a row the person has Off, and still turns the node Off', () => {
    const service = started()
    expect(service.change((rows) => setState(rows, { id: GATEWAYS, key: 'ipfs' }, 'off')).ok).toBe(true)
    expect(migrateCarriedSettings({ service, settings: retired({ [SOURCE]: 'gateways' }), carries: CARRIES })).toBe(1)
    expect(modes(service)).toEqual({ node: 'off', gateways: 'off' })
  })

  it('keeps the setting in the file until the packet\'s rows are in the registry, then carries it', () => {
    const settings = retired({ [SOURCE]: 'gateways' })
    const service = open(profile())
    service.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES, log: () => {} })).toBe(0)
    expect(settings.kept.get(SOURCE), 'the file keeps it').toBe('gateways')
    addPacket(service)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(2)
    expect(modes(service)).toEqual({ node: 'off', gateways: 'on' })
  })

  it('reads nothing in a private window', () => {
    const settings = retired({ [SOURCE]: 'gateways' })
    const dir = profile()
    started(dir)
    const service = open(dir, true)
    service.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(0)
    expect(settings.kept.get(SOURCE)).toBe('gateways')
  })
})

describe('the same file, with the order it held', () => {
  const ORDER = 'owner:on ipfs-node:on ipfs-gateways:ask https:on http:off'
  const start = (initial: Record<string, unknown>): { readonly service: IntegrationsService, readonly settings: ReturnType<typeof retired> } => {
    const service = started()
    const settings = retired(initial)
    const order = migrateLoadOrder({ service, settings, carries: CARRIES, log: () => {} })
    migrateCarriedSettings({ service, settings, carries: CARRIES, orderBrought: order === 'migrated' })
    return { service, settings }
  }

  it('lets the order win: the source is read as nothing and leaves the file', () => {
    const { service, settings } = start({ 'web3.loadOrder': ORDER, [SOURCE]: 'gateways' })
    expect(modes(service)).toEqual({ node: 'on', gateways: 'ask' })
    expect([...settings.kept.keys()]).toEqual([])
  })

  it('gives the rows the source\'s modes when the file held no order, or one this build does not read', () => {
    expect(modes(start({ [SOURCE]: 'gateways' }).service)).toEqual({ node: 'off', gateways: 'on' })
    const refused = start({ 'web3.loadOrder': 'not an order', [SOURCE]: 'gateways' })
    expect(modes(refused.service)).toEqual({ node: 'off', gateways: 'on' })
    expect([...refused.settings.kept.keys()]).toEqual([])
  })
})
