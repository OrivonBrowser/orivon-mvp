// What a person kept for the Swarm node row of an earlier build's load order is given, once, to the row of the Swarm package's reader that took over: a row they had Off starts Off,
// and the carry runs one time. Uses the real listing of the Swarm package, which names the row it took over.
import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import { SWARM_PROTOCOL_DECLARATION, SWARM_RECORD } from '../../../packages/swarm/integration/declaration.js'
import { SWARM_PACKET } from '../../../packages/swarm/listing.js'
import { parseLoadOrder } from '../../../protocols/resolution/load-order.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { originOf } from '../install-entry-points.js'
import { loadOrderOf, modeOfEarlier, useModeOfEarlier } from '../builtins/loading.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { builtIn, installed, profile } from './support.js'

const ORIGIN = originOf(SWARM_PACKET)
const CARRIES = rowCarriesOf([SWARM_PACKET])
const SWARM = `${ORIGIN}#swarm@bzz`

/** The rows an earlier build seeded in the load order: the owner's record, the Swarm node's row under its plain id, and HTTPS. */
const EARLIER = [
  builtIn('load-owner', 'data-gathering', 'contenthash', { state: 'on', position: 0 }),
  builtIn('load-swarm-node', 'data-gathering', 'bzz', { state: 'on', position: 1, place: 'early' }),
  builtIn('load-https', 'data-gathering', 'https', { state: 'on', position: 2 })
]
/** The rows this build seeds: the earlier ones without the Swarm node's. */
const NOW = EARLIER.filter((row) => !row.id.includes('swarm'))

const open = (userData: string, privateSession = false): IntegrationsService => createIntegrationsService({ userData, privateSession, log: () => {} })
const modeOf = (service: IntegrationsService): string | undefined => loadOrderOf(service.entries()).find((row) => row.id === SWARM)?.mode
const addPacket = (service: IntegrationsService): void => {
  for (const input of [installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN), installed(SWARM_PROTOCOL_DECLARATION, SWARM_RECORD, ORIGIN, { row: { record: SWARM_RECORD } })]) expect(service.install(input).ok).toBe(true)
}
function earlierProfile (swarm: 'on' | 'ask' | 'off'): string {
  const dir = profile()
  const before = open(dir)
  before.seedBuiltIns(EARLIER)
  expect(before.change((rows) => setState(rows, { id: 'builtin:load-swarm-node', key: 'bzz' }, swarm)).ok).toBe(true)
  return dir
}

describe('the Swarm row a packet took over from an earlier build', () => {
  it('names the id the registry gives the row that took over from the Swarm node row', () => {
    expect(CARRIES).toEqual([{ from: 'swarm-node', to: SWARM, setting: { key: 'web3.swarmNode', when: false, mode: 'off' } }])
  })

  it('wakes a person who had the Swarm node row Off to the package\'s row Off, and does not carry again', () => {
    const dir = earlierProfile('off')
    const now = open(dir)
    now.seedBuiltIns(NOW)
    addPacket(now)
    expect(modeOf(now), 'the packet declares the row On').toBe('on')
    expect(now.carryModes(CARRIES)).toBe(1)
    expect(modeOf(now)).toBe('off')
    expect(now.carryModes(CARRIES), 'nothing left to carry in the same run').toBe(0)
    expect(now.change((rows) => setState(rows, { id: SWARM, key: 'bzz' }, 'on')).ok).toBe(true)
    const later = open(dir)
    later.seedBuiltIns(NOW)
    expect(later.carryModes(CARRIES), 'the choice was forgotten when it was given').toBe(0)
    expect(modeOf(later), 'what the person set afterwards stands').toBe('on')
  })

  it('keeps an Ask the person gave the row, which the packet declares On', () => {
    const now = open(earlierProfile('ask'))
    now.seedBuiltIns(NOW)
    addPacket(now)
    now.carryModes(CARRIES)
    expect(modeOf(now)).toBe('ask')
  })

  it('carries nothing before the packet\'s row is there, and gives the row the mode as it arrives', () => {
    const now = open(earlierProfile('off'))
    now.seedBuiltIns(NOW)
    expect(now.carryModes(CARRIES), 'the packet has not been added').toBe(0)
    addPacket(now)
    expect(modeOf(now), 'the row arrived with the mode the person kept').toBe('off')
    expect(now.carryModes(CARRIES), 'nothing is left to carry').toBe(0)
  })

  it('carries nothing in a private window, and leaves a row the person never changed On', () => {
    const privateNow = open(earlierProfile('off'), true)
    privateNow.seedBuiltIns(NOW)
    expect(privateNow.carryModes(CARRIES)).toBe(0)
    const untouched = open(profile())
    untouched.seedBuiltIns(NOW)
    addPacket(untouched)
    expect(untouched.carryModes(CARRIES)).toBe(0)
    expect(modeOf(untouched)).toBe('on')
  })
})

describe('the settings file\'s order, which an earlier build wrote with the Swarm node row\'s plain id', () => {
  it('reads its word as the Swarm package\'s row, in the place and mode the text gives it, and leaves it out when no packet took the row over', () => {
    const text = 'owner:on swarm-node:off https:on http:off'
    expect(parseLoadOrder(text, new Map(CARRIES.map((carry) => [carry.from, carry.to])))?.map((row) => `${row.id}:${row.mode}`)).toEqual(['owner:on', `${SWARM}:off`, 'https:on', 'http:off'])
    expect(parseLoadOrder(text)?.map((row) => row.id)).toEqual(['owner', 'https', 'http'])
  })
})

describe('the switch of the Networks page and the node over the rows of the package that took over the Swarm node row', () => {
  const open2 = (): IntegrationsService => { const service = open(profile()); service.seedBuiltIns(NOW); addPacket(service); return service }

  it('reads the row\'s mode under the earlier id, and sets it On or Off without moving any other row or the order', () => {
    const service = open2()
    const order = (): string[] => loadOrderOf(service.entries()).map((row) => row.id)
    const before = order()
    expect(modeOfEarlier(service.entries(), CARRIES, 'swarm-node')).toBe('on')
    expect(service.change(useModeOfEarlier('swarm-node', 'off', CARRIES)).ok).toBe(true)
    expect(modeOfEarlier(service.entries(), CARRIES, 'swarm-node')).toBe('off')
    expect(modeOf(service)).toBe('off')
    expect(loadOrderOf(service.entries()).filter((row) => row.id !== SWARM).map((row) => row.mode)).toEqual(['on', 'on'])
    expect(service.change(useModeOfEarlier('swarm-node', 'on', CARRIES)).ok).toBe(true)
    expect(modeOf(service)).toBe('on')
    expect(order()).toEqual(before)
  })

  it('refuses while no row took over, and while the packet is not in the registry', () => {
    const service = open(profile())
    service.seedBuiltIns(NOW)
    expect(modeOfEarlier(service.entries(), CARRIES, 'swarm-node')).toBeUndefined()
    expect(service.change(useModeOfEarlier('swarm-node', 'off', CARRIES)).ok).toBe(false)
    addPacket(service)
    expect(service.change(useModeOfEarlier('swarm-node', 'off', [])).ok).toBe(false)
    expect(modeOf(service)).toBe('on')
  })
})
