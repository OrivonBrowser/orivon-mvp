import { describe, expect, it } from 'vitest'
import { originOf } from '../../main/preinstalled/snapshot.js'
import { createGnosisNetProvider } from '../../main/standards/builtin-providers/gnosis-net.js'
import { createLightClientSwitches } from '../../main/verifier/light-client-switches.js'
import { HELIOS_PACKET, carryHeliosSwitch } from '../helios/main/index.js'
import type { HeliosInputs } from '../helios/main/index.js'
import type { EarlierKey, SwitchRow } from '../helios/main/carry.js'

// `web3.lightClient` still gates core's own client of Gnosis Chain (its provider, its checkpoint renewal, its row's health): carrying the earlier switch into the package's rows must
// leave it where the person put it, or a person who switched the light clients off finds Gnosis Chain's running again at the next read, with no switch in sight to say so.

const ORIGIN = originOf(HELIOS_PACKET)
const ROW: SwitchRow = { id: `${ORIGIN}#helios`, key: 'ETH_NET_0_1', origin: ORIGIN, builtIn: false }
const DEFAULTS: Record<EarlierKey, string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.lightClient': true, 'web3.lightClientCarried': false }

/** A profile as an earlier version left it, and what core reads of it: the light client's gate, and the provider of Gnosis Chain that stands behind it. */
function profile (held: Partial<Record<EarlierKey, string | boolean>>) {
  const values = { ...DEFAULTS, ...held }
  const switches = createLightClientSwitches({ idleHost: () => {}, startHost: () => {}, changed: () => {}, gnosisServers: { changed: () => false } })
  switches.enableBy(() => values['web3.lightClient'] === true)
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

describe('carrying the earlier switch of the light clients', () => {
  it('switches the package\'s rows off and leaves Gnosis Chain\'s client switched off, as the person had it', () => {
    const { gnosis, inputs, switched } = profile({ 'web3.lightClient': false })
    expect(gnosis.switchedOff?.()).toBe(true)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(gnosis.switchedOff?.()).toBe(true)
  })

  it('never turns on a light client that was on, and carries nothing while the switch is on', () => {
    const { gnosis, inputs, switched } = profile({})
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([])
    expect(gnosis.switchedOff?.()).toBe(false)
  })

  it('carries once: a row the person turned on afterwards is not switched off at the next start', () => {
    const { gnosis, inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch(inputs)
    carryHeliosSwitch(inputs)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(gnosis.switchedOff?.()).toBe(true)
  })

  it('carries at a later start when the package had no row at the first, and Gnosis Chain stays off meanwhile', () => {
    const { values, gnosis, inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch({ ...inputs, rows: () => [] })
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
    expect(gnosis.switchedOff?.()).toBe(true)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(gnosis.switchedOff?.()).toBe(true)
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
