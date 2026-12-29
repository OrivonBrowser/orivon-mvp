import { describe, expect, it } from 'vitest'
import type { Integration } from '../../../contracts/index.js'
import { setState } from '../../../integrations/registry-edit.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { createIntegrationsService } from '../../integrations/integrations-service.js'
import type { IntegrationsService } from '../../integrations/integrations-service.js'
import { seedBuiltins } from '../../integrations/seed-builtins.js'
import { installed, profile } from '../../integrations/tests/support.js'
import { standardId } from '../../integrations/builtins/standards.js'
import { standardIsOn, standardOffOf, standardOffShown, standardSwitchOf } from '../standard-switch.js'

const CODE = 'ETH_NET_0_1'
const STORE = 'STORE_0_1@shop.example'
const STORE_ORIGIN = 'https://shop.example'
const store: Integration = { type: 'standard', id: 'store', name: 'Store', code: STORE, module: 'store.json', hash: 'ee'.repeat(32) }

function rig (): IntegrationsService {
  const service = createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  return service
}

const switchRow = (service: IntegrationsService, id: string, state: 'on' | 'off'): void => {
  expect(service.change((rows) => setState(rows, { id, key: 'standard' }, state)).ok).toBe(true)
}

describe('the switch of a standard, read from its row', () => {
  it('is on for every standard Orivon defines as the build ships them, so a build asks nothing it did not ask before', () => {
    const service = rig()
    for (const module of OFFICIAL_MODULES) expect(standardIsOn(service.entries(), module.code), module.code).toBe(true)
    expect(service.entries().filter((row) => row.type === 'standard' && row.state !== 'on')).toEqual([])
  })

  it('goes off with the row and on with it again, and moves no other standard', () => {
    const service = rig()
    const on = standardSwitchOf(() => service)
    switchRow(service, standardId(CODE), 'off')
    expect(on.isOn(CODE)).toBe(false)
    expect(on.isOn('NAMES_0_1')).toBe(true)
    switchRow(service, standardId(CODE), 'on')
    expect(on.isOn(CODE)).toBe(true)
  })

  it('reads the row of an installed standard by the code it declares, off with its own switch', () => {
    const service = rig()
    expect(service.install(installed(store, 'standard', STORE_ORIGIN)).ok).toBe(true)
    const on = standardSwitchOf(() => service)
    expect(on.isOn(STORE)).toBe(true)
    const row = service.entries().find((entry) => entry.type === 'standard' && !entry.builtIn)
    expect(row?.id).toBe(`${STORE_ORIGIN}#store`)
    switchRow(service, `${STORE_ORIGIN}#store`, 'off')
    expect(on.isOn(STORE)).toBe(false)
    expect(on.isOn(CODE)).toBe(true)
    switchRow(service, `${STORE_ORIGIN}#store`, 'on')
    expect(on.isOn(STORE)).toBe(true)
  })

  it('has no switch to be off for a standard no row defines, and is off for a registry that is not up', () => {
    const service = rig()
    // A module an integration of another type brings (a node defining its own code) has no standard row: nothing the person could have switched off.
    expect(standardSwitchOf(() => service).isOn('NOT_A_CODE_0_1')).toBe(true)
    expect(standardIsOn([], CODE)).toBe(true)
    expect(standardSwitchOf(() => undefined).isOn(CODE)).toBe(false)
  })

  it('does not take a row that is not a standard for the switch of one', () => {
    const service = rig()
    const rows = service.entries().filter((row) => row.type !== 'standard')
    expect(rows.length).toBeGreaterThan(0)
    expect(standardIsOn(rows.map((row) => ({ ...row, state: 'off' as const })), CODE)).toBe(true)
  })

  it('reads the registry at every ask, so a switch the person turned counts at once', () => {
    const service = rig()
    let reads = 0
    const on = standardSwitchOf(() => { reads += 1; return service })
    on.isOn(CODE)
    switchRow(service, standardId(CODE), 'off')
    expect(on.isOn(CODE)).toBe(false)
    expect(reads).toBe(2)
  })
})

describe('the switch as a page draws it', () => {
  const view = { lookup: (code: string) => code.startsWith('ETH_NET_0_1') ? { code: CODE } : null } as unknown as Parameters<typeof standardOffOf>[0]

  it('says a code is off while the standard that defines it is, a profile of it too, and no other code', () => {
    const service = rig()
    const off = standardOffShown(view, () => service)
    expect(off(CODE)).toBe(false)
    switchRow(service, standardId(CODE), 'off')
    expect(off(CODE)).toBe(true)
    expect(off('ETH_NET_0_1_READONLY')).toBe(true)
    expect(off('NAMES_0_1')).toBe(false)
    switchRow(service, standardId(CODE), 'on')
    expect(off(CODE)).toBe(false)
  })

  it('marks nothing while the registry that holds the switch cannot be read, where the broker reads every standard as off', () => {
    expect(standardOffOf(view, () => undefined)(CODE)).toBe(true)
    expect(standardOffShown(view, () => undefined)(CODE)).toBe(false)
  })
})
