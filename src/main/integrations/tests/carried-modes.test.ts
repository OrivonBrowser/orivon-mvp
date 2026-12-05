// What a person kept for a built-in row an earlier build had in the load order is given, once, to the row of a packet that took over from it: a row they had Off starts Off,
// the carry runs one time, and a row of another integration keeps its place. Uses the real listing of the IPFS package, which names the rows it took over.
import { describe, expect, it } from 'vitest'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { setState } from '../../../integrations/registry-edit.js'
import { entriesOfType } from '../../../integrations/registry-model.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { parseLoadOrder } from '../../../protocols/resolution/load-order.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { originOf } from '../../preinstalled/snapshot.js'
import { loadOrderOf } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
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
const addPacket = (service: IntegrationsService): void => {
  for (const input of [installed(IPFS_DECLARATION, 'ipfs', ORIGIN), ...declaredRowsOf(IPFS_DECLARATION).map((facts) => installed(IPFS_DECLARATION, facts.record, ORIGIN, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))]) expect(service.install(input).ok).toBe(true)
}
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
    expect(CARRIES).toEqual([{ from: 'ipfs-node', to: NODE }, { from: 'ipfs-gateways', to: GATEWAYS }])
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

  it('waits for the row of the packet to be in the registry, and carries when it is', () => {
    const dir = earlierProfile('off', 'on')
    const now = open(dir)
    now.seedBuiltIns(NOW)
    expect(now.carryModes(CARRIES), 'the packet has not been added').toBe(0)
    addPacket(now)
    expect(now.carryModes(CARRIES)).toBe(2)
    expect(modeOf(now, NODE)).toBe('off')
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
    expect(rows).toEqual(['owner:on', `${NODE}:off`, 'swarm-node:on', `${GATEWAYS}:on`, 'https:on', 'http:off'])
  })

  it('leaves such a word out when no row took over from it, as it always did', () => {
    expect(parseLoadOrder(TEXT)?.map((row) => row.id)).toEqual(['owner', 'swarm-node', 'https', 'http'])
  })
})
