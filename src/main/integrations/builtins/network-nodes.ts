// The nodes Orivon runs for the person that are still core's: the light client of Gnosis Chain. A site can use them
// and the person can put a node of their own before or after. A light client also sends a transaction the site signed.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

export const GNOSIS_LIGHT_CLIENT_ID = 'builtin:gnosis-light-client'
/** What the person reads for Gnosis Chain's light client, on its row and in the question its provider answers. */
export const GNOSIS_LIGHT_CLIENT_NAME = 'Gnosis Chain light client'

export const networkNodesSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: GNOSIS_LIGHT_CLIENT_ID, type: 'network-node', key: 'GNOSIS_NET_0_1_READONLY', name: GNOSIS_LIGHT_CLIENT_NAME, provides: ['GNOSIS_NET_0_1_READONLY', 'GNOSIS_NET_0_1'], installedAt: 0 }
]

const GNOSIS_REF = { id: GNOSIS_LIGHT_CLIENT_ID, key: 'GNOSIS_NET_0_1_READONLY' }

/** Whether the row of Gnosis Chain's light client is on: undefined while the registry holds no such row. */
export function lightClientRowOn (entries: readonly IntegrationEntry[]): boolean | undefined {
  const row = findEntry(entries, GNOSIS_REF)
  return row === undefined ? undefined : row.state !== 'off'
}

/** Puts the row of Gnosis Chain's light client where the light client's setting says: on or off. */
export function followLightClient (on: boolean): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => findEntry(entries, GNOSIS_REF) === undefined ? { ok: true, entries } : setState(entries, GNOSIS_REF, on ? 'on' : 'off')
}

/**
 * The person's switch of Gnosis Chain's light client, written from its row. A switch made here is the person's word, so an earlier version's "off" that a package's carry has not
 * read yet (`web3.lightClientCarried`) is settled by it and never read again: the person's own change is not an earlier switch to carry into another row.
 */
export function lightClientSwitch (settings: { readonly set: (key: 'web3.lightClient' | 'web3.lightClientCarried', value: boolean) => unknown }): (on: boolean) => void {
  return (on) => {
    if (!on) settings.set('web3.lightClientCarried', true)
    settings.set('web3.lightClient', on)
  }
}
