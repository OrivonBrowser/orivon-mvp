// The nodes Orivon runs for the person that are still core's: the light client of Gnosis Chain. A site can use them
// and the person can put a node of their own before or after. A light client also sends a transaction the site signed.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { findEntry } from '../../../integrations/registry-model.js'
import type { EntryRef, IntegrationEntry } from '../../../integrations/registry-model.js'

export const GNOSIS_LIGHT_CLIENT_ID = 'builtin:gnosis-light-client'
/** What the person reads for Gnosis Chain's light client, on its row and in the question its provider answers. */
export const GNOSIS_LIGHT_CLIENT_NAME = 'Gnosis Chain light client'

export const networkNodesSource = (): readonly NewBuiltIn[] => [
  { builtIn: true, id: GNOSIS_LIGHT_CLIENT_ID, type: 'network-node', key: 'GNOSIS_NET_0_1_READONLY', name: GNOSIS_LIGHT_CLIENT_NAME, provides: ['GNOSIS_NET_0_1_READONLY', 'GNOSIS_NET_0_1'], installedAt: 0 }
]

/** The setting that switches the nodes this file lists: their rows follow it, and a person's change of a row is written to it. */
export const NODE_SWITCH_SETTING = 'web3.lightClient'

/** The rows this file lists, as the registry names them. */
const switched = (): readonly EntryRef[] => networkNodesSource().map(({ id, key }) => ({ id, key }))

/** Whether the rows of the nodes this file lists are on: undefined while the registry holds none of them. */
export function nodeRowsOn (entries: readonly IntegrationEntry[]): boolean | undefined {
  const rows = switched().flatMap((ref) => findEntry(entries, ref) ?? [])
  return rows.length === 0 ? undefined : rows.every((row) => row.state !== 'off')
}

/** Puts the rows of the nodes this file lists where their setting says: on or off. */
export function followNodeSwitch (on: boolean): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    let edit: RegistryEdit = { ok: true, entries }
    for (const ref of switched()) {
      if (findEntry(edit.entries, ref) === undefined) continue
      edit = setState(edit.entries, ref, on ? 'on' : 'off')
      if (!edit.ok) return edit
    }
    return edit
  }
}

/**
 * The person's switch of the nodes this file lists, written from their rows. A switch made here is the person's word, so an earlier version's "off" that a package's carry has not
 * read yet (`web3.lightClientCarried`) is settled by it and never read again: the person's own change is not an earlier switch to carry into another row.
 */
export function nodeSwitchSetting (settings: { readonly set: (key: typeof NODE_SWITCH_SETTING | 'web3.lightClientCarried', value: boolean) => unknown }): (on: boolean) => void {
  return (on) => {
    if (!on) settings.set('web3.lightClientCarried', true)
    settings.set(NODE_SWITCH_SETTING, on)
  }
}
