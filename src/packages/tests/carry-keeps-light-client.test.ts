import { describe, expect, it } from 'vitest'
import { originOf } from '../../main/integrations/install-entry-points.js'
import { HELIOS_PACKET, carryHeliosSwitch } from '../helios/main/index.js'
import type { HeliosInputs } from '../helios/main/index.js'
import type { EarlierKey, SwitchRow } from '../helios/main/carry.js'

// The earlier switches of the light clients (`web3.lightClient` for Ethereum, `web3.nodeLightClient` for Gnosis Chain) are carried once, under one flag, into the package's rows: either switch
// being off starts the package off, because the package now answers both chains.

const ORIGIN = originOf(HELIOS_PACKET)
const ROW: SwitchRow = { id: `${ORIGIN}#helios`, key: 'ETH_NET_0_1', origin: ORIGIN, builtIn: false }
const DEFAULTS: Record<EarlierKey, string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': true, 'web3.lightClientCarried': false }

/** A profile as an earlier version left it. */
function profile (held: Partial<Record<keyof typeof DEFAULTS, string | boolean>>) {
  const values = { ...DEFAULTS, ...held }
  const switched: string[] = []
  const inputs: HeliosInputs = {
    isPrivate: false,
    settings: { get: (key) => values[key], reset: (key) => { values[key] = DEFAULTS[key] }, set: (key, value) => { values[key] = value }, loaded: () => true, onChange: () => {} },
    say: () => {},
    refuse: () => {},
    note: () => {},
    rows: () => [ROW],
    switchOff: (row) => { switched.push(row.id); return true }
  }
  return { values, inputs, switched }
}

describe('carrying the earlier switches of the light clients into the package', () => {
  it('switches the package\'s rows off when the Ethereum switch was off', () => {
    const { values, inputs, switched } = profile({ 'web3.lightClient': false })
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClientCarried']).toBe(true)
  })

  it('switches the package\'s rows off when only the Gnosis Chain switch was off: the package answers both chains', () => {
    const { values, inputs, switched } = profile({ 'web3.nodeLightClient': false })
    expect(values['web3.lightClient']).toBe(true)
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClientCarried']).toBe(true)
  })

  it('never turns on a light client that was on, and carries nothing while both switches are on', () => {
    const { values, inputs, switched } = profile({})
    carryHeliosSwitch(inputs)
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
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
