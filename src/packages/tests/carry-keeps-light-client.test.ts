import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { setState } from '../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../standards/official/index.js'
import { GNOSIS_LIGHT_CLIENT_ID, nodeSwitchOf, nodeSwitchRuns } from '../../main/integrations/builtins/network-nodes.js'
import { createIntegrationsService } from '../../main/integrations/integrations-service.js'
import type { IntegrationsService } from '../../main/integrations/integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../../main/integrations/seed-builtins.js'
import { profile as profileDir } from '../../main/integrations/tests/support.js'
import { originOf } from '../../main/integrations/install-entry-points.js'
import { createGnosisNetProvider } from '../../main/standards/builtin-providers/gnosis-net.js'
import { createLightClientSwitches } from '../../main/verifier/light-client-switches.js'
import { HELIOS_PACKET, carryHeliosSwitch } from '../helios/main/index.js'
import type { HeliosInputs } from '../helios/main/index.js'
import type { EarlierKey, SwitchRow } from '../helios/main/carry.js'

// The earlier switch of the light clients (`web3.lightClient`) is carried by each consumer once, under a flag of its own: the package's rows, and core's own client of Gnosis Chain, whose row
// is the switch the person has for it (`web3.nodeLightClient`, the setting its provider, its checkpoint renewal and its health follow). Neither carry may write what the other still reads.

const ORIGIN = originOf(HELIOS_PACKET)
const ROW: SwitchRow = { id: `${ORIGIN}#helios`, key: 'ETH_NET_0_1', origin: ORIGIN, builtIn: false }
const KEY = 'GNOSIS_NET_0_1_READONLY'
const DEFAULTS: Record<EarlierKey | 'web3.nodeLightClientCarried', string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': true, 'web3.lightClientCarried': false, 'web3.nodeLightClientCarried': false }

/** A profile as an earlier version left it, and what core reads of it: the light client's gate, and the provider of Gnosis Chain that stands behind it. */
function profile (held: Partial<Record<keyof typeof DEFAULTS, string | boolean>>) {
  const values = { ...DEFAULTS, ...held }
  const switches = createLightClientSwitches({ idleHost: () => {}, startHost: () => {}, changed: () => {}, gnosisServers: { changed: () => false } })
  switches.enableBy(() => nodeSwitchRuns({ get: (key) => values[key] }))
  const gnosis = createGnosisNetProvider({} as never, { lightClientOff: switches.switchedOff } as never)
  const switched: string[] = []
  const inputs: HeliosInputs = {
    isPrivate: false,
    settings: { get: (key) => values[key], reset: (key) => { values[key] = DEFAULTS[key] }, set: (key, value) => { values[key] = value }, loaded: () => true },
    say: () => {},
    refuse: () => {},
    rows: () => [ROW],
    switchOff: (row) => { switched.push(row.id); return true }
  }
  return { values, gnosis, inputs, switched }
}

describe('carrying the earlier switch of the light clients into the package', () => {
  it('switches the package\'s rows off and leaves what core\'s client of Gnosis Chain follows as it was', () => {
    const { values, gnosis, inputs, switched } = profile({ 'web3.lightClient': false, 'web3.nodeLightClient': false })
    expect(gnosis.switchedOff?.()).toBe(true)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(gnosis.switchedOff?.()).toBe(true)
    expect(values['web3.nodeLightClient']).toBe(false)
    expect(values['web3.nodeLightClientCarried']).toBe(false)
  })

  it('keeps core\'s client of Gnosis Chain off when the earlier switch is off and the row\'s mirror never ran, as when the integrations subsystem failed to start', () => {
    const { values, gnosis, inputs } = profile({ 'web3.lightClient': false })
    expect(values['web3.nodeLightClient']).toBe(true)
    expect(gnosis.switchedOff?.()).toBe(true)
    carryHeliosSwitch(inputs)
    expect(gnosis.switchedOff?.()).toBe(true)
    expect(values['web3.lightClient']).toBe(false)
  })

  it('gates the verifier\'s light client on the switch\'s own reading, which no setting\'s default can open: the boot reads it, not the setting alone', () => {
    const boot = readFileSync(new URL('../../main/index.ts', import.meta.url), 'utf8')
    const line = boot.split('\n').find((each) => each.includes('lightClientEnabled:'))
    expect(line).toContain('nodeSwitchRuns(')
    expect(line).not.toContain("'web3.nodeLightClient'")
  })

  it('never turns on a light client that was on, and carries nothing while the switch is on', () => {
    const { gnosis, inputs, switched } = profile({})
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([])
    expect(gnosis.switchedOff?.()).toBe(false)
  })

  it('carries once: a row the person turned on afterwards is not switched off at the next start', () => {
    const { inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch(inputs)
    carryHeliosSwitch(inputs)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
  })

  it('carries at a later start when the package had no row at the first', () => {
    const { values, inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch({ ...inputs, rows: () => [] })
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClient']).toBe(false)
  })

  it('does not record the switch as carried when the registry refuses a row, so the next start tries again', () => {
    const { values, inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch({ ...inputs, switchOff: () => false })
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
  })
})

/**
 * One settings store for both consumers of the earlier switch: Helios's carry, which waits for the package's rows, and the row of core's client of Gnosis Chain, which takes the earlier "off"
 * at its first start and is the person's switch after. A start is the mirror starting again over the same registry, as a restart of the browser would.
 */
function both (earlier: boolean) {
  const { values, inputs, switched } = profile({ 'web3.lightClient': earlier })
  const rows: SwitchRow[] = []
  const service = createIntegrationsService({ userData: profileDir(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const listeners = new Set<(change: { key: string }) => void>()
  const notify = (key: string): void => { for (const listener of [...listeners]) listener({ key }) }
  const settings = {
    get: (key: 'web3.nodeLightClient' | 'web3.nodeLightClientCarried' | 'web3.lightClient') => values[key],
    set: (key: 'web3.nodeLightClient' | 'web3.nodeLightClientCarried', value: boolean) => { values[key] = value; notify(key) }
  }
  // While `gate.blocked`, the registry refuses every change, as one whose file cannot be used does.
  const gate = { blocked: false }
  const refusing: IntegrationsService = { ...service, change: (edit) => gate.blocked ? { ok: false, reason: 'list-unreadable' } : service.change(edit) }
  const start = (): (() => void) => mirrorBuiltins(refusing, {
    settings: { get: () => undefined, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    lightClient: nodeSwitchOf(settings)
  })
  const carry = (): void => carryHeliosSwitch({ ...inputs, rows: () => rows })
  const person = (state: 'on' | 'off'): void => { expect(service.change((all) => setState(all, { id: GNOSIS_LIGHT_CLIENT_ID, key: KEY }, state)).ok).toBe(true) }
  const gnosisRow = () => service.entries().find((each) => each.id === GNOSIS_LIGHT_CLIENT_ID && each.key === KEY)
  return { values, switched, rows, start, carry, person, gnosisRow, gate, announce: notify }
}

describe('each consumer of the earlier switch takes its "off" once, whatever the order of starts', () => {
  it('switches Helios\'s rows off at a later start when the Gnosis row was switched on at the first', () => {
    const { values, switched, rows, start, carry, person, gnosisRow } = both(false)
    const stop = start()
    carry()
    expect(gnosisRow()?.state).toBe('off')
    person('on')
    stop()
    start()
    rows.push(ROW)
    carry()
    expect(switched).toEqual([ROW.id])
    expect(gnosisRow()?.state).toBe('on')
    expect(values['web3.lightClientCarried']).toBe(true)
  })

  it('switches Helios\'s rows off at a later start when the Gnosis row was switched on and off again', () => {
    const { values, switched, rows, start, carry, person, gnosisRow } = both(false)
    const stop = start()
    carry()
    person('on')
    person('off')
    stop()
    start()
    rows.push(ROW)
    carry()
    expect(switched).toEqual([ROW.id])
    expect(gnosisRow()?.state).toBe('off')
    expect(values['web3.lightClientCarried']).toBe(true)
    expect(values['web3.lightClient']).toBe(false)
  })

  it('takes the earlier "off" into the Gnosis row once, whether Helios\'s carry came before or after, and the row is the switch after that', () => {
    const { values, switched, rows, start, carry, person, gnosisRow } = both(false)
    rows.push(ROW)
    carry()
    expect(values['web3.lightClientCarried']).toBe(true)
    const stop = start()
    expect(gnosisRow()?.state).toBe('off')
    expect(values['web3.nodeLightClientCarried']).toBe(true)
    person('on')
    stop()
    start()
    carry()
    expect(gnosisRow()?.state).toBe('on')
    expect(values['web3.nodeLightClient']).toBe(true)
    expect(switched).toEqual([ROW.id])
  })

  it('carries Helios\'s switch at a later start whatever the Gnosis row\'s start did while the registry refused it, and the Gnosis setting stays off throughout', () => {
    const { values, switched, rows, start, carry, gnosisRow, gate, announce } = both(false)
    gate.blocked = true
    const stop = start()
    carry()
    announce('network.route.kind')
    announce('network.route.kind')
    expect(values['web3.nodeLightClient']).toBe(false)
    expect(values['web3.lightClient']).toBe(false)
    gate.blocked = false
    stop()
    start()
    rows.push(ROW)
    carry()
    expect(switched).toEqual([ROW.id])
    expect(gnosisRow()?.state).toBe('off')
    expect(values['web3.nodeLightClient']).toBe(false)
  })

  it('keeps both carries off a profile whose switch was on: nothing is switched off and no flag is set', () => {
    const { values, switched, rows, start, carry, gnosisRow } = both(true)
    start()
    rows.push(ROW)
    carry()
    expect(switched).toEqual([])
    expect(gnosisRow()?.state).toBe('on')
    expect(values['web3.lightClientCarried']).toBe(false)
    expect(values['web3.nodeLightClientCarried']).toBe(false)
  })
})
