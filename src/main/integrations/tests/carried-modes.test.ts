// What a person kept for a built-in row an earlier build had in the load order is given, once, to the row of a packet that took over from it: a row they had Off starts Off,
// the carry runs one time, and a row of another integration keeps its place. Uses the real listing of the IPFS package, which names the rows it took over.
import { describe, expect, it } from 'vitest'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { moveInList, setState } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../../packages/swarm/listing.js'
import { ipfsSourceOf, parseLoadOrder } from '../../../protocols/resolution/load-order.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { rowSourcesOf } from '../../verifier/scheme-claims.js'
import { ipfsNodeRowUsed } from '../../verifier/host-config.js'
import { originOf } from '../install-entry-points.js'
import { asEarlierRows, loadOrderOf, useNodeCardSource } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { installIpfsPacket } from './ipfs-packet.test-helpers.js'
import { builtIn, installed, profile } from './support.js'

const ORIGIN = originOf(IPFS_PACKET)
const CARRIES = rowCarriesOf([IPFS_PACKET])
const NODE = `${ORIGIN}#ipfs@ipfs.node`
const GATEWAYS = `${ORIGIN}#ipfs@ipfs.gateways`
const OTHER = 'https://other.example#reader@web3'

/** The rows an earlier build seeded in the load order, with the two the packet took over under the ids it kept them by. */
const EARLIER = [
  builtIn('load-owner', 'data-gathering', 'contenthash', { state: 'on', position: 0 }),
  builtIn('load-ipfs-node', 'data-gathering', 'ipfs', { state: 'on', position: 1, place: 'early' }),
  builtIn('load-ipfs-gateways', 'data-gathering', 'ipfs', { state: 'ask', position: 2, place: 'late' }),
  builtIn('load-https', 'data-gathering', 'https', { state: 'on', position: 3 })
]
/** The rows this build seeds: the earlier ones without the two the packet took over. */
const NOW = EARLIER.filter((row) => !row.id.includes('ipfs'))

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const modeOf = (service: IntegrationsService, id: string): string | undefined => loadOrderOf(service.entries()).find((row) => row.id === id)?.mode
const addPacket = installIpfsPacket
const addOther = (service: IntegrationsService): void => {
  const declaration = { type: 'protocol', id: 'reader', name: 'Reader', schemes: ['web3'], loadRows: [{ record: 'web3', place: 'late', source: 'Sites', note: 'not checked' }] } as never
  for (const input of [installed(declaration, 'web3', 'https://other.example'), installed(declaration, 'web3', 'https://other.example', { row: { record: 'web3' } })]) expect(service.install(input).ok).toBe(true)
}
/** The order an earlier build's registry showed, and what it kept for the two rows. */
const orderOf = (service: IntegrationsService): string[] => loadOrderOf(service.entries()).map((row) => row.id)
function earlierProfile (node: 'on' | 'ask' | 'off', gateways: 'on' | 'ask' | 'off', withOther = false): string {
  const dir = profile()
  const before = open(dir)
  before.seedBuiltIns(EARLIER)
  if (withOther) addOther(before)
  for (const [id, mode] of [['builtin:load-ipfs-node', node], ['builtin:load-ipfs-gateways', gateways]] as const) expect(before.change((rows) => setState(rows, { id, key: 'ipfs' }, mode)).ok).toBe(true)
  return dir
}

describe('the rows a packet took over from an earlier build', () => {
  it('names the id the registry gives each row that took over', () => {
    expect(CARRIES).toEqual([{ from: 'ipfs-node', to: NODE, setting: expect.objectContaining({ key: 'web3.ipfsSource' }) }, { from: 'ipfs-gateways', to: GATEWAYS, setting: expect.objectContaining({ key: 'web3.ipfsSource' }) }])
    expect(declaredRowsOf(IPFS_DECLARATION).map((facts) => facts.own)).toEqual(expect.arrayContaining(['node', 'gateways']))
  })

  it('wakes a person who had the node Off and the gateways On to the node Off and the gateways On', () => {
    const dir = earlierProfile('off', 'on')
    const now = open(dir)
    now.seedBuiltIns(NOW)
    addPacket(now)
    expect(modeOf(now, NODE), 'the packet declares the node On').toBe('on')
    expect(now.carryModes(CARRIES)).toBe(2)
    expect(modeOf(now, NODE)).toBe('off')
    expect(modeOf(now, GATEWAYS)).toBe('on')
  })

  it('never switches on a row the person had Off', () => {
    const now = open(earlierProfile('off', 'off'))
    now.seedBuiltIns(NOW)
    addPacket(now)
    now.carryModes(CARRIES)
    expect([modeOf(now, NODE), modeOf(now, GATEWAYS)]).toEqual(['off', 'off'])
  })

  it('keeps an Ask the person gave the node, which the packet declares On', () => {
    const now = open(earlierProfile('ask', 'ask'))
    now.seedBuiltIns(NOW)
    addPacket(now)
    now.carryModes(CARRIES)
    expect([modeOf(now, NODE), modeOf(now, GATEWAYS)]).toEqual(['ask', 'ask'])
  })

  it('runs once: what the person sets afterwards, and a later start, are left alone', () => {
    const dir = earlierProfile('off', 'on')
    const first = open(dir)
    first.seedBuiltIns(NOW)
    addPacket(first)
    expect(first.carryModes(CARRIES)).toBe(2)
    expect(first.carryModes(CARRIES), 'nothing left to carry in the same run').toBe(0)
    expect(first.change((rows) => setState(rows, { id: NODE, key: 'ipfs' }, 'on')).ok).toBe(true)
    const later = open(dir)
    later.seedBuiltIns(NOW)
    expect(later.carryModes(CARRIES), 'the choice was forgotten when it was given').toBe(0)
    expect([modeOf(later, NODE), modeOf(later, GATEWAYS)]).toEqual(['on', 'on'])
  })

  it('waits for the row of the packet to be in the registry, and gives it the mode as the row arrives, so no reader of the order sees the packet\'s own', () => {
    const dir = earlierProfile('off', 'on')
    const now = open(dir)
    now.seedBuiltIns(NOW)
    expect(now.carryModes(CARRIES), 'the packet has not been added').toBe(0)
    const seen: Array<string | undefined> = []
    now.onChange(() => { seen.push(modeOf(now, NODE)) })
    addPacket(now)
    expect(seen.length, 'the registry told its listeners of the packet').toBeGreaterThan(0)
    expect(seen.filter((mode) => mode !== undefined), 'the node row was never read On').not.toContain('on')
    expect([modeOf(now, NODE), modeOf(now, GATEWAYS)]).toEqual(['off', 'on'])
    expect(now.carryModes(CARRIES), 'nothing is left to carry').toBe(0)
  })

  it('does not undo what the person sets after the row arrived, when another packet is added', () => {
    const now = open(earlierProfile('off', 'on'))
    now.seedBuiltIns(NOW)
    now.carryModes(CARRIES)
    addPacket(now)
    expect(now.change((rows) => setState(rows, { id: NODE, key: 'ipfs' }, 'on')).ok).toBe(true)
    addOther(now)
    expect(modeOf(now, NODE)).toBe('on')
  })

  it('leaves a node the person had Off unused until the carry, and unused after it: what the host reads is the registry\'s rows', () => {
    const now = open(earlierProfile('off', 'on'))
    now.seedBuiltIns(NOW)
    const used = (): boolean => ipfsNodeRowUsed(loadOrderOf(now.entries()), rowSourcesOf(now))
    expect(used(), 'the packet is not in the registry yet').toBe(false)
    now.carryModes(CARRIES)
    addPacket(now)
    expect(used(), 'the row arrived Off').toBe(false)
    expect(now.change((rows) => setState(rows, { id: NODE, key: 'ipfs' }, 'ask')).ok).toBe(true)
    expect(used(), 'a person who turns it back on reads from it').toBe(true)
  })

  it('carries nothing in a private window, whose rows are the profile\'s as it holds them', () => {
    const dir = earlierProfile('off', 'on')
    const now = open(dir, true)
    now.seedBuiltIns(NOW)
    expect(now.carryModes(CARRIES)).toBe(0)
  })

  it('leaves the row of another integration where it stood among the rows that stay', () => {
    const dir = profile()
    const earlier = open(dir)
    earlier.seedBuiltIns(EARLIER)
    addOther(earlier)
    const stayed = orderOf(earlier).filter((id) => !id.includes('ipfs-'))
    expect(stayed).toEqual(['owner', OTHER, 'https'])
    const now = open(dir)
    now.seedBuiltIns(NOW)
    addPacket(now)
    now.carryModes(CARRIES)
    expect(orderOf(now).filter((id) => !id.startsWith(ORIGIN))).toEqual(stayed)
    expect(modeOf(now, OTHER)).toBe('on')
    expect(entriesOfType(now.entries(), 'data-gathering').some((row) => row.id.includes('ipfs-'))).toBe(false)
  })
})

describe('the settings file\'s order, which an earlier build wrote with the earlier ids', () => {
  const TEXT = 'owner:on ipfs-node:off swarm-node:on ipfs-gateways:on https:on http:off'
  it('reads a word of an earlier row as the row that took over from it, in the place and mode the text gives it', () => {
    const rows = parseLoadOrder(TEXT, new Map(CARRIES.map((carry) => [carry.from, carry.to])))?.map((row) => `${row.id}:${row.mode}`)
    expect(rows, 'a word of a row no packet here took over is left out').toEqual(['owner:on', `${NODE}:off`, `${GATEWAYS}:on`, 'https:on', 'http:off'])
  })

  it('leaves such a word out when no row took over from it, as it always did', () => {
    expect(parseLoadOrder(TEXT)?.map((row) => row.id)).toEqual(['owner', 'https', 'http'])
  })
})

describe('the IPFS source the Networks view sets, over the rows of the packet that took over the earlier ones', () => {
  const open2 = (): IntegrationsService => { const service = open(profile()); service.seedBuiltIns(NOW); addPacket(service); return service }
  const modes = (service: IntegrationsService): string[] => [modeOf(service, NODE) ?? '', modeOf(service, GATEWAYS) ?? '']

  it('sets the node as On with the gateways asked, and reads it back as the earlier ids', () => {
    const service = open2()
    expect(service.change(useNodeCardSource('ipfs', 'node', CARRIES)).ok).toBe(true)
    expect(modes(service)).toEqual(['on', 'ask'])
    expect(ipfsSourceOf(asEarlierRows(loadOrderOf(service.entries()), CARRIES))).toBe('node')
  })

  it('sets the gateways as On with the node Off, keeps every other row, and reads it back', () => {
    const service = open2()
    const before = loadOrderOf(service.entries()).filter((row) => !row.id.startsWith(ORIGIN))
    expect(service.change(useNodeCardSource('ipfs', 'gateways', CARRIES)).ok).toBe(true)
    expect(modes(service)).toEqual(['off', 'on'])
    expect(loadOrderOf(service.entries()).filter((row) => !row.id.startsWith(ORIGIN))).toEqual(before)
    expect(ipfsSourceOf(asEarlierRows(loadOrderOf(service.entries()), CARRIES))).toBe('gateways')
  })

  it('leaves the row of another packet that took over from an earlier row as it was, however the choice is set', () => {
    const service = open2()
    const swarmOrigin = originOf(SWARM_PACKET)
    const swarm = `${swarmOrigin}#swarm@bzz`
    for (const input of [installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, swarmOrigin), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, swarmOrigin, { row: { record: SWARM_RECORD } })]) expect(service.install(input).ok).toBe(true)
    const both = rowCarriesOf([IPFS_PACKET, SWARM_PACKET])
    expect(both.map((carry) => carry.to), 'the packets took over rows of two record types').toContain(swarm)
    for (const mode of ['on', 'off', 'ask'] as const) {
      expect(service.change((rows) => setState(rows, { id: swarm, key: SWARM_RECORD }, mode)).ok).toBe(true)
      for (const choice of ['gateways', 'node'] as const) {
        expect(service.change(useNodeCardSource('ipfs', choice, both)).ok).toBe(true)
        expect(modeOf(service, swarm), `the ${choice} choice leaves a row of another record type as it was`).toBe(mode)
      }
    }
    expect(service.change(useNodeCardSource('ipfs', 'gateways', both)).ok).toBe(true)
    expect(modes(service)).toEqual(['off', 'on'])
  })

  it('sets the rows of the record type the caller names and no other: the Swarm record moves the Swarm row and leaves the IPFS rows as they were', () => {
    const service = open2()
    const swarmOrigin = originOf(SWARM_PACKET)
    const swarm = `${swarmOrigin}#swarm@bzz`
    for (const input of [installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, swarmOrigin), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, swarmOrigin, { row: { record: SWARM_RECORD } })]) expect(service.install(input).ok).toBe(true)
    const both = rowCarriesOf([IPFS_PACKET, SWARM_PACKET])
    expect(service.change((rows) => setState(rows, { id: swarm, key: SWARM_RECORD }, 'ask')).ok).toBe(true)
    const ipfsModes = modes(service)
    expect(service.change(useNodeCardSource(SWARM_RECORD, 'gateways', both)).ok).toBe(true)
    expect(modeOf(service, swarm), 'a row that reads through a node is the node row of its record: the gateways choice skips it').toBe('off')
    expect(modes(service), 'the IPFS rows are of another record type than the one asked').toEqual(ipfsModes)
    expect(service.change(useNodeCardSource(SWARM_RECORD, 'node', both)).ok).toBe(true)
    expect(modeOf(service, swarm)).toBe('on')
    expect(modes(service)).toEqual(ipfsModes)
  })

  it('keeps the person\'s position of the rows', () => {
    const service = open2()
    const ids = (): string[] => loadOrderOf(service.entries()).map((row) => row.id)
    expect(service.change((rows) => moveInList(rows, { id: GATEWAYS, key: 'ipfs' }, 0)).ok).toBe(true)
    const moved = ids()
    expect(service.change(useNodeCardSource('ipfs', 'gateways', CARRIES)).ok).toBe(true)
    expect(ids()).toEqual(moved)
  })

  it('reads no source when neither row is On, and the node when both are', () => {
    const service = open2()
    for (const [node, gateways, source] of [['off', 'ask', undefined], ['on', 'on', 'node']] as const) {
      expect(service.change((rows) => setState(setState(rows, { id: NODE, key: 'ipfs' }, node).ok ? (setState(rows, { id: NODE, key: 'ipfs' }, node) as { entries: typeof rows }).entries : rows, { id: GATEWAYS, key: 'ipfs' }, gateways)).ok).toBe(true)
      expect(ipfsSourceOf(asEarlierRows(loadOrderOf(service.entries()), CARRIES))).toBe(source)
    }
  })
})

describe('the words of the rows that took over, which the declaration holds now', () => {
  const rows = IPFS_DECLARATION.type === 'protocol' ? IPFS_DECLARATION.loadRows ?? [] : []
  const row = (id: string) => rows.find((each) => each.id === id)

  it('gives the gateways row a reason of its own, and the node the name its row had', () => {
    expect(row('gateways')?.yes).toContain('through public gateways after your node could not serve it')
    expect(row('node')?.source).toBe("Orivon's IPFS node")
  })

  it('words each offer so that it stands alone and ends in once', () => {
    for (const each of rows) expect(each.offer?.endsWith('once')).toBe(true)
  })
})
