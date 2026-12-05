import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { GNOSIS_LIGHT_CLIENT_ID, nodeSwitchSetting } from '../builtins/network-nodes.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import type { MirrorSources } from '../seed-builtins.js'
import { profile } from './support.js'

// Gnosis Chain's light client has no control in Settings: its row is the switch a person has, and the setting every reader of the client follows is written from it. An earlier version's
// "off" is carried into the row, and the row can be switched on again.

const KEY = 'GNOSIS_NET_0_1_READONLY'
const open = (): IntegrationsService => createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
const row = (service: IntegrationsService): IntegrationEntry | undefined => service.entries().find((each) => each.id === GNOSIS_LIGHT_CLIENT_ID && each.key === KEY)
const person = (service: IntegrationsService, state: 'on' | 'off'): void => { expect(service.change((rows) => setState(rows, { id: GNOSIS_LIGHT_CLIENT_ID, key: KEY }, state)).ok).toBe(true) }

/** The settings as the mirror reads and writes them, with the light client's pair and the carry's record. */
function settingsOf (held: { lightClient: boolean, carried?: boolean }) {
  const listeners = new Set<(change: { key: string }) => void>()
  const values: Record<'web3.lightClient' | 'web3.lightClientCarried', boolean> = { 'web3.lightClient': held.lightClient, 'web3.lightClientCarried': held.carried ?? false }
  const write = (key: 'web3.lightClient' | 'web3.lightClientCarried', value: boolean): void => { values[key] = value; for (const listener of [...listeners]) listener({ key }) }
  const sources: MirrorSources = {
    settings: { get: (key) => key === 'network.route.kind' ? 'nym' : undefined, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    lightClient: { on: () => values['web3.lightClient'], set: nodeSwitchSetting({ set: write }) }
  }
  return { values, sources, write }
}

function started (held: { lightClient: boolean, carried?: boolean }) {
  const service = open()
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const settings = settingsOf(held)
  return { service, ...settings, start: () => mirrorBuiltins(service, settings.sources) }
}

describe('Gnosis Chain\'s light client row and its setting', () => {
  it('has the row off when the earlier switch was off, and switches it back on from the row', () => {
    const { service, values, start } = started({ lightClient: false })
    expect(row(service)?.state).toBe('on')
    start()
    expect(row(service)?.state).toBe('off')
    expect(values['web3.lightClient']).toBe(false)
    person(service, 'on')
    expect(values['web3.lightClient']).toBe(true)
    expect(row(service)?.state).toBe('on')
  })

  it('leaves the row and the setting on when both are on', () => {
    const { service, values, start } = started({ lightClient: true })
    start()
    expect(row(service)?.state).toBe('on')
    expect(values).toEqual({ 'web3.lightClient': true, 'web3.lightClientCarried': false })
  })

  it('never turns on a row the person turned off: at a start the setting follows it, whatever the setting said', () => {
    const { service, values, start } = started({ lightClient: true })
    person(service, 'off')
    start()
    expect(row(service)?.state).toBe('off')
    expect(values['web3.lightClient']).toBe(false)
  })

  it('never turns on a setting that is off, on any start order: the row follows it before and after the registry moves', () => {
    const { service, values, start } = started({ lightClient: false })
    const stop = start()
    stop()
    start()
    expect(row(service)?.state).toBe('off')
    expect(values['web3.lightClient']).toBe(false)
    person(service, 'on')
    person(service, 'off')
    expect(values['web3.lightClient']).toBe(false)
  })

  it('writes the setting off when the person turns the row off, and settles the earlier switch so a package\'s carry never reads this as one', () => {
    const { service, values, start } = started({ lightClient: true })
    start()
    person(service, 'off')
    expect(values).toEqual({ 'web3.lightClient': false, 'web3.lightClientCarried': true })
    person(service, 'on')
    expect(values).toEqual({ 'web3.lightClient': true, 'web3.lightClientCarried': true })
  })

  it('does not settle the earlier switch when it is only carried into the row: a package\'s carry still reads it', () => {
    const { service, values, start } = started({ lightClient: false })
    start()
    expect(row(service)?.state).toBe('off')
    expect(values['web3.lightClientCarried']).toBe(false)
  })

  it('has the row follow a later change of the setting', () => {
    const { service, write, start } = started({ lightClient: true })
    start()
    write('web3.lightClient', false)
    expect(row(service)?.state).toBe('off')
    write('web3.lightClient', true)
    expect(row(service)?.state).toBe('on')
  })

  it('does nothing while the registry holds no row for it', () => {
    const service = open()
    const settings = settingsOf({ lightClient: false })
    mirrorBuiltins(service, settings.sources)
    expect(row(service)).toBeUndefined()
    expect(settings.values['web3.lightClient']).toBe(false)
  })
})
