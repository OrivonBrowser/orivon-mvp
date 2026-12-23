import { afterEach, describe, expect, it, vi } from 'vitest'
import { clearAfterPassSteps, afterPreinstallPass, preinstallPassEnded } from '../../main/preinstalled/carry-inputs.js'
import { originOf } from '../../main/integrations/install-entry-points.js'
import { clearHostOffers } from '../../main/integration-host/host-offer-hook.js'
import { lendEarlierSettings } from '../preinstalled.js'
import type { CarryInputs } from '../preinstalled.js'
import { HELIOS_PACKET } from '../helios/main/index.js'
import type { EarlierKey, SwitchRow } from '../helios/main/carry.js'

// The earlier switch is carried at the start (once the settings are read) and again as each pass that adds the packets ends: a packet added after the start's wait has its rows only then.

const ORIGIN = originOf(HELIOS_PACKET)
const ROW: SwitchRow = { id: `${ORIGIN}#helios`, key: 'ETH_NET_0_1', origin: ORIGIN, builtIn: false }

afterEach(() => {
  clearAfterPassSteps()
  clearHostOffers()
})

/** A profile whose light clients were switched off, with the rows the registry holds right now, as the boot wires it. */
function boot (held: { loaded?: boolean } = {}) {
  const values: Record<EarlierKey, string | boolean> = { 'web3.ethServers': 'orivon', 'web3.ethRpcs': '', 'web3.ethBeacon': '', 'web3.gnosisServers': 'orivon', 'web3.gnosisRpcs': '', 'web3.gnosisBeacon': '', 'web3.nodeLightClient': true, 'web3.lightClient': false, 'web3.lightClientCarried': false }
  const rows: SwitchRow[] = []
  const switched: string[] = []
  const state = { loaded: held.loaded ?? true }
  const inputs: CarryInputs = {
    isPrivate: false,
    folder: '/no-profile', vault: () => ({ read: async () => ({ state: 'none' as const }), has: () => false, remove: async () => {} }), chosen: () => [], retireRows: () => {}, broker: () => undefined, registry: () => undefined,
    settings: { get: (key) => values[key], reset: () => {}, set: (key, value) => { values[key] = value }, loaded: () => state.loaded, onChange: () => {}, retiredValue: () => undefined, dropRetired: () => {} },
    say: () => {},
    refuse: () => {},
    note: () => {},
    rows: () => rows,
    switchOff: (row) => { switched.push(row.id); return true }
  }
  const carryOn = lendEarlierSettings(inputs)
  afterPreinstallPass(carryOn)
  return { values, rows, switched, state, carryOn }
}

describe('the earlier switch, carried again as a pass that adds the packets ends', () => {
  it('switches the rows off when the pass ends after the start\'s carry found none, and records the carry once', () => {
    const { values, rows, switched, carryOn } = boot()
    carryOn()
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
    rows.push(ROW)
    preinstallPassEnded()
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClientCarried']).toBe(true)
    preinstallPassEnded()
    expect(switched).toEqual([ROW.id])
  })

  it('does not switch a row off that the person turned on after the carry', () => {
    const { rows, switched, carryOn } = boot()
    rows.push(ROW)
    carryOn()
    expect(switched).toEqual([ROW.id])
    preinstallPassEnded()
    preinstallPassEnded()
    expect(switched).toEqual([ROW.id])
  })

  it('carries nothing while the settings are not read, even when a pass ends then, and carries once they are', () => {
    const { values, rows, switched, state, carryOn } = boot({ loaded: false })
    rows.push(ROW)
    preinstallPassEnded()
    carryOn()
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
    state.loaded = true
    carryOn()
    expect(switched).toEqual([ROW.id])
    expect(values['web3.lightClientCarried']).toBe(true)
  })

  it('leaves a switch that was on alone however many passes end', () => {
    const { values, rows, switched } = boot()
    values['web3.lightClient'] = true
    rows.push(ROW)
    preinstallPassEnded()
    expect(switched).toEqual([])
    expect(values['web3.lightClientCarried']).toBe(false)
  })

  it('goes on to the other steps when one fails, and says so', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const ran: string[] = []
    afterPreinstallPass(() => { throw new Error('a step failed') })
    afterPreinstallPass(() => { ran.push('second') })
    preinstallPassEnded()
    expect(ran).toEqual(['second'])
    expect(error).toHaveBeenCalledWith('[preinstalled] a step after a pass failed:', expect.any(Error))
    error.mockRestore()
  })
})
