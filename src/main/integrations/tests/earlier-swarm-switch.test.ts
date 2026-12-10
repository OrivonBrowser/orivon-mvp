// What a person's Swarm switch of an earlier build means once the Swarm package's row took over from it: with the switch off, a bzz:// load is not served by the package, its node is
// not asked to run, and the load says why. Real registry, the real listing of the Swarm package, the real walk of the load order and the real controller of the node; only the reader
// the walk would ask is a stand-in that counts its calls.
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../../packages/swarm/listing.js'
import { defineProtocol } from '../../../protocols/protocol.js'
import { ProtocolRegistry } from '../../../protocols/registry.js'
import type { WalkRequest } from '../../../protocols/registry.js'
import type { DataGatherer, MountedSite } from '../../../protocols/resolution/providers.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../protocols/resolution/records.js'
import { referenceCid } from '../../../protocols/swarm/reference.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { originOf } from '../install-entry-points.js'
import { loadOrderOf, modeOfEarlier } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { migrateCarriedSettings } from '../migrate-carried-settings.js'
import { builtIn, installed, profile } from './support.js'

const ORIGIN = originOf(SWARM_PACKET)
const CARRIES = rowCarriesOf([SWARM_PACKET])
const SWARM = `${ORIGIN}#swarm@bzz`
const SWITCH = 'web3.swarmNode'
const SWARM_CID = referenceCid('ca6357a08e317d15ec560fef34e4c45f8f19f01c372aa70f169edb7a2c9e5d5e')
const NOW = [builtIn('load-owner', 'data-gathering', 'contenthash', { state: 'on', position: 0 }), builtIn('load-https', 'data-gathering', 'https', { state: 'on', position: 1 })]

/** The settings file's retired keys, as the store holds them. */
function retired (initial: Record<string, unknown>): { readonly kept: Map<string, unknown>, readonly retiredValue: (key: string) => unknown, readonly dropRetired: (key: string) => void } {
  const kept = new Map(Object.entries(initial))
  return { kept, retiredValue: (key) => kept.get(key), dropRetired: (key) => { kept.delete(key) } }
}

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const modeOf = (service: IntegrationsService): string | undefined => loadOrderOf(service.entries()).find((row) => row.id === SWARM)?.mode
const addPacket = (service: IntegrationsService): void => {
  for (const input of [installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN, { row: { record: SWARM_RECORD } })]) expect(service.install(input).ok).toBe(true)
}
/** A profile at its first start of this build: the packet is added and its row is On, as the declaration says. */
function started (dir = profile()): IntegrationsService {
  const service = open(dir)
  service.seedBuiltIns(NOW)
  addPacket(service)
  return service
}

describe('the switch of an earlier build, carried into the Swarm package\'s row', () => {
  it('names the retired setting beside the row id', () => {
    expect(CARRIES).toEqual([{ from: 'swarm-node', to: SWARM, setting: { key: SWITCH, when: false, mode: 'off' } }])
  })

  it('gives a person with the switch off the row Off, once: the setting leaves the file and a later change of the row stands', () => {
    const dir = profile()
    const settings = retired({ [SWITCH]: false })
    const first = started(dir)
    expect(modeOf(first), 'the declaration says On').toBe('on')
    expect(migrateCarriedSettings({ service: first, settings, carries: CARRIES })).toBe(1)
    expect(modeOf(first)).toBe('off')
    expect(settings.kept.has(SWITCH), 'the setting is dropped once the registry kept the row').toBe(false)
    expect(migrateCarriedSettings({ service: first, settings, carries: CARRIES }), 'nothing left to carry').toBe(0)
    expect(first.change((rows) => setState(rows, { id: SWARM, key: 'bzz' }, 'on')).ok).toBe(true)
    const later = open(dir)
    later.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service: later, settings, carries: CARRIES })).toBe(0)
    expect(modeOf(later), 'what the person set afterwards stands').toBe('on')
  })

  it('gives an Ask row Off while the switch was off, and never turns a row On', () => {
    const asked = started()
    expect(asked.change((rows) => setState(rows, { id: SWARM, key: 'bzz' }, 'ask')).ok).toBe(true)
    expect(migrateCarriedSettings({ service: asked, settings: retired({ [SWITCH]: false }), carries: CARRIES })).toBe(1)
    expect(modeOf(asked)).toBe('off')
    const off = started()
    expect(off.change((rows) => setState(rows, { id: SWARM, key: 'bzz' }, 'off')).ok).toBe(true)
    const on = retired({ [SWITCH]: true })
    expect(migrateCarriedSettings({ service: off, settings: on, carries: CARRIES }), 'a switch that was on carries nothing').toBe(0)
    expect(modeOf(off), 'a row the person had Off stays Off').toBe('off')
    expect(on.kept.has(SWITCH), 'and the setting leaves the file').toBe(false)
    const untouched = started()
    expect(migrateCarriedSettings({ service: untouched, settings: retired({}), carries: CARRIES })).toBe(0)
    expect(modeOf(untouched)).toBe('on')
  })

  it('keeps the setting in the file until the packet\'s row is in the registry, then carries it', () => {
    const settings = retired({ [SWITCH]: false })
    const service = open(profile())
    service.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES, log: () => {} })).toBe(0)
    expect(settings.kept.get(SWITCH), 'the file keeps it').toBe(false)
    addPacket(service)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(1)
    expect(modeOf(service)).toBe('off')
  })

  it('reads nothing in a private window, whose rows are the profile\'s as it holds them', () => {
    const settings = retired({ [SWITCH]: false })
    const dir = profile()
    started(dir)
    const service = open(dir, true)
    service.seedBuiltIns(NOW)
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(0)
    expect(settings.kept.get(SWITCH)).toBe(false)
  })

  it('drops a value that is not a boolean without touching the row', () => {
    const settings = retired({ [SWITCH]: 'no' })
    const service = started()
    expect(migrateCarriedSettings({ service, settings, carries: CARRIES })).toBe(0)
    expect(settings.kept.has(SWITCH)).toBe(false)
    expect(modeOf(service)).toBe('on')
  })
})

describe('a bzz:// load for a person whose Swarm switch was off', () => {
  const chain = { via: 'chain', block: 1, offchain: false, answeredBy: { id: 'helios', provider: 'Helios', proven: true } } as const
  const record: NameRecord = { type: 'bzz', key: 'content.bzz', pointer: { kind: 'swarm', cid: SWARM_CID }, provenance: chain }
  const calls: unknown[] = []
  const reader: DataGatherer = {
    id: SWARM,
    supports: () => true,
    async mount () {
      calls.push('asked')
      return { gatherer: SWARM, root: { kind: 'swarm', cid: SWARM_CID }, pointers: [], open: async () => { throw new Error('not used') }, ddoc: () => ({ status: 'met', refusals: [] }) } satisfies MountedSite
    }
  }
  const walk = async (order: WalkRequest['order']): Promise<unknown> => await new ProtocolRegistry([defineProtocol({ id: 'test', schemes: [], topLevelDomains: ['eth'] }, { sources: [{ row: SWARM, gatherer: reader, installed: { type: 'bzz', name: 'Swarm' } }] })])
    .walk('a.eth', [record], { order, signal: new AbortController().signal, deadlineAt: Date.now() + 10_000, loading: () => {} }).catch((error: unknown) => error)

  beforeEach(() => { calls.length = 0; vi.resetModules() })

  it('is not served by the package, and the node is not asked to run: the row is Off, the node says why, and the load says it found no row to load from', async () => {
    const service = started()
    migrateCarriedSettings({ service, settings: retired({ [SWITCH]: false }), carries: CARRIES })
    const order = loadOrderOf(service.entries())
    expect(order.find((row) => row.id === SWARM)).toEqual({ id: SWARM, mode: 'off' })
    const refused = await walk(order)
    expect(calls, 'the package\'s reader is never asked').toEqual([])
    expect(refused).toBeInstanceOf(ResolutionError)
    expect(String((refused as Error).message)).not.toBe('')
    // The node's controller follows the same row, as main gives it.
    const swarm = await import('../../../packages/swarm/main/node-subsystem.js')
    swarm.configureSwarmNode({ enabled: () => modeOfEarlier(service.entries(), CARRIES, 'swarm-node') !== 'off' })
    expect(swarm.swarmNode.state()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
    expect(await swarm.swarmNode.ensure()).toEqual({ state: 'off', reason: swarm.SWARM_SWITCHED_OFF })
  })

  it('is served by the package while the row is On, so the stand-in reader is what the walk asks', async () => {
    const service = started()
    const served = await walk(loadOrderOf(service.entries()))
    expect(calls).toEqual(['asked'])
    expect(served).toMatchObject({ site: { servedFrom: { source: SWARM, record: 'bzz' } } })
  })
})
