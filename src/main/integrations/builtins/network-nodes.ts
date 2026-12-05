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

/** The setting that switches the nodes this file lists: their rows follow it, and a person's change of a row is written to it. Nothing else writes it, and nothing it holds is another consumer's. */
export const NODE_SWITCH_SETTING = 'web3.nodeLightClient'
/** Whether an earlier version's "off" was carried into the rows this file lists: set once they took it, so a row the person turns on later is not switched off at the next start. */
export const NODE_CARRIED_SETTING = 'web3.nodeLightClientCarried'
/** An earlier version's switch of every light client. It is read, never written: each consumer carries an "off" of it once, under a carried flag of its own, so one's carry never settles another's. */
const EARLIER_SWITCH_SETTING = 'web3.lightClient'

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

/** The settings the switch of the nodes this file lists reads and writes. */
export interface NodeSwitchSettings {
  readonly get: (key: typeof NODE_SWITCH_SETTING | typeof NODE_CARRIED_SETTING | typeof EARLIER_SWITCH_SETTING) => unknown
  readonly set: (key: typeof NODE_SWITCH_SETTING | typeof NODE_CARRIED_SETTING, value: boolean) => unknown
}

/** What the rows of the nodes this file lists follow and write: their setting, and an earlier version's "off" that they take once. */
export interface NodeSwitch {
  readonly on: () => boolean
  /** Writes the setting from a change the person made to a row. */
  readonly set: (on: boolean) => void
  /** Whether an earlier version's "off" waits to be carried into the rows: it was off and the rows have not taken it. */
  readonly earlierOff: () => boolean
  /** Records that the rows took it. The earlier setting itself is left as it is, for the consumers that carry it later. */
  readonly carried: () => void
}

const earlierOffIn = (settings: Pick<NodeSwitchSettings, 'get'>): boolean => settings.get(EARLIER_SWITCH_SETTING) === false && settings.get(NODE_CARRIED_SETTING) !== true

export function nodeSwitchOf (settings: NodeSwitchSettings): NodeSwitch {
  return {
    on: () => settings.get(NODE_SWITCH_SETTING) === true,
    set: (on) => { settings.set(NODE_SWITCH_SETTING, on) },
    earlierOff: () => earlierOffIn(settings),
    carried: () => { settings.set(NODE_CARRIED_SETTING, true) }
  }
}

/**
 * Whether the nodes this file lists may run: their setting is on and no earlier "off" waits for the row to take it. Whatever starts a client, or says whether it runs, reads this and not the
 * setting alone, so an earlier "off" holds at a start where the mirror of the rows never ran (the setting then still holds its default, on).
 */
export function nodeSwitchRuns (settings: Pick<NodeSwitchSettings, 'get'>): boolean {
  return settings.get(NODE_SWITCH_SETTING) === true && !earlierOffIn(settings)
}
