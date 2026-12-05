import { describe, expect, it } from 'vitest'
import { setState } from '../../../integrations/registry-edit.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { OFFICIAL_MODULES } from '../../../standards/official/index.js'
import { GNOSIS_LIGHT_CLIENT_ID, nodeSwitchOf } from '../builtins/network-nodes.js'
import { createIntegrationsService } from '../integrations-service.js'
import type { IntegrationsService } from '../integrations-service.js'
import { mirrorBuiltins, seedBuiltins } from '../seed-builtins.js'
import type { MirrorSources } from '../seed-builtins.js'
import { profile } from './support.js'

// Gnosis Chain's light client has no control in Settings: its row is the switch a person has, and the setting every reader of the client follows is written from it, and only that one. An
// earlier version's "off" is carried into the row once, under a flag of its own, and the row can be switched on again.

const KEY = 'GNOSIS_NET_0_1_READONLY'
const open = (): IntegrationsService => createIntegrationsService({ userData: profile(), privateSession: false, log: () => {} })
const row = (service: IntegrationsService): IntegrationEntry | undefined => service.entries().find((each) => each.id === GNOSIS_LIGHT_CLIENT_ID && each.key === KEY)
const person = (service: IntegrationsService, state: 'on' | 'off'): void => { expect(service.change((rows) => setState(rows, { id: GNOSIS_LIGHT_CLIENT_ID, key: KEY }, state)).ok).toBe(true) }

type Key = 'web3.lightClient' | 'web3.lightClientCarried' | 'web3.nodeLightClient' | 'web3.nodeLightClientCarried'
/** What a profile holds: the earlier version's switch and the flag of its carry into Helios's rows, then the row's own setting and the flag of its carry. */
interface Held { readonly earlier: boolean, readonly earlierCarried?: boolean, readonly row?: boolean, readonly rowCarried?: boolean }

/** The settings as the mirror reads and writes them, with every key the two carries and the row's switch use. */
function settingsOf (held: Held) {
  const listeners = new Set<(change: { key: string }) => void>()
  const values: Record<Key, boolean> = {
    'web3.lightClient': held.earlier,
    'web3.lightClientCarried': held.earlierCarried ?? false,
    'web3.nodeLightClient': held.row ?? true,
    'web3.nodeLightClientCarried': held.rowCarried ?? false
  }
  const write = (key: Key, value: boolean): void => { values[key] = value; for (const listener of [...listeners]) listener({ key }) }
  const sources: MirrorSources = {
    settings: { get: (key) => key === 'network.route.kind' ? 'nym' : undefined, onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } } },
    lightClient: nodeSwitchOf({ get: (key) => values[key], set: write })
  }
  return { values, sources, write }
}

function started (held: Held) {
  const service = open()
  seedBuiltins(service, { modules: OFFICIAL_MODULES })
  const settings = settingsOf(held)
  return { service, ...settings, start: () => mirrorBuiltins(service, settings.sources) }
}

const NODE = 'web3.nodeLightClient'
const EARLIER = 'web3.lightClient'

describe('Gnosis Chain\'s light client row and its setting', () => {
  it('takes the earlier "off" into the row, and switches it back on from the row', () => {
    const { service, values, start } = started({ earlier: false })
    expect(row(service)?.state).toBe('on')
    start()
    expect(row(service)?.state).toBe('off')
    expect(values).toEqual({ [EARLIER]: false, 'web3.lightClientCarried': false, [NODE]: false, 'web3.nodeLightClientCarried': true })
    person(service, 'on')
    expect(row(service)?.state).toBe('on')
    expect(values).toEqual({ [EARLIER]: false, 'web3.lightClientCarried': false, [NODE]: true, 'web3.nodeLightClientCarried': true })
  })

  it('takes the earlier "off" once: a row the person turned on stays on at the next start', () => {
    const { service, values, start } = started({ earlier: false })
    const stop = start()
    person(service, 'on')
    stop()
    start()
    expect(row(service)?.state).toBe('on')
    expect(values[NODE]).toBe(true)
    expect(values[EARLIER]).toBe(false)
  })

  it('does not take the earlier "off" again once the row has, whatever the row\'s setting says', () => {
    const { service, values, start } = started({ earlier: false, row: true, rowCarried: true })
    start()
    expect(row(service)?.state).toBe('on')
    expect(values[NODE]).toBe(true)
  })

  it('leaves the row and every setting as they are when the earlier switch is on and the row is on', () => {
    const { service, values, start } = started({ earlier: true })
    start()
    expect(row(service)?.state).toBe('on')
    expect(values).toEqual({ [EARLIER]: true, 'web3.lightClientCarried': false, [NODE]: true, 'web3.nodeLightClientCarried': false })
  })

  it('never turns on a row the person turned off: at a start the setting follows it, whatever the setting said', () => {
    const { service, values, start } = started({ earlier: true })
    person(service, 'off')
    start()
    expect(row(service)?.state).toBe('off')
    expect(values[NODE]).toBe(false)
  })

  it('never turns on a setting that is off, on any start order: the row follows it before and after the registry moves', () => {
    const { service, values, start } = started({ earlier: true, row: false })
    const stop = start()
    stop()
    start()
    expect(row(service)?.state).toBe('off')
    expect(values[NODE]).toBe(false)
    person(service, 'on')
    person(service, 'off')
    expect(values[NODE]).toBe(false)
  })

  it('writes only its own setting when the person changes the row: the earlier switch and the flag of the package\'s carry are never touched', () => {
    const { service, values, start } = started({ earlier: true })
    start()
    person(service, 'off')
    expect(values).toEqual({ [EARLIER]: true, 'web3.lightClientCarried': false, [NODE]: false, 'web3.nodeLightClientCarried': false })
    person(service, 'on')
    expect(values).toEqual({ [EARLIER]: true, 'web3.lightClientCarried': false, [NODE]: true, 'web3.nodeLightClientCarried': false })
  })

  it('has the row follow a later change of its setting', () => {
    const { service, write, start } = started({ earlier: true })
    start()
    write(NODE, false)
    expect(row(service)?.state).toBe('off')
    write(NODE, true)
    expect(row(service)?.state).toBe('on')
  })

  it('does nothing while the registry holds no row for it, and records nothing: the next start takes the earlier "off"', () => {
    const service = open()
    const settings = settingsOf({ earlier: false })
    mirrorBuiltins(service, settings.sources)
    expect(row(service)).toBeUndefined()
    expect(settings.values).toEqual({ [EARLIER]: false, 'web3.lightClientCarried': false, [NODE]: true, 'web3.nodeLightClientCarried': false })
  })
})
