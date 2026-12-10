// The main side's copy of the settings of the IPFS node that the package owns: whether the node may ask a lookup service, the relay a published site is reached through, and whether published
// sites stay announced. The node's page keeps them and reports each change (`../node-report/`); this copy answers the reader's lent lookup switch and gives a private window the profile's values to
// start from. Until the page has told a value, the settings the browser's own file still holds from an earlier version stand for it (`EarlierSetting`, read only: moving them is the page's, through the
// listing's carry), so a switch the person turned Off answers Off before the page has started and in a private window. Pure: the file they are kept in is given, so the rules run under plain vitest.
// Opening a port on the router is not here: that stays the person's choice on the page, and nothing in this file can cause a router mapping.
import { EARLIER_SETTING_KEYS } from '../../node-settings-file.js'
import { FILE_VERSION, KEY_OF, NODE_DEFAULTS, acceptable, valuesOfFile } from '../../node-values.js'
import type { NodeSetting, NodeValueKey, NodeValues } from '../../node-values.js'

export { NODE_DEFAULTS, acceptable, valuesOfFile }
export type { NodeValueKey, NodeValues }

/** Where the values are kept: `read` answers the file's text or nothing, `write` says whether the text was kept. */
export interface NodeSettingsFile {
  readonly read: () => string | undefined
  readonly write: (text: string) => boolean
}

/** What the browser still holds of an earlier version's settings, by the key that version wrote: the value as the browser's file gave it, or nothing. Read only, and read at each use: the file is read after the package starts. */
export type EarlierSetting = (key: string) => unknown

/** What the browser's side reads of the node's settings, and the way the page's report reaches them. */
export interface NodeSettingsPort {
  /** Whether the node may ask a lookup service, as well as its network, who holds a site. */
  readonly lookupService: () => boolean
  /** The circuit relay a published site is reached through, empty for none. */
  readonly publishRelay: () => string
  /** Changes one setting; false when the value is not one it takes. */
  readonly set: (setting: NodeSetting, value: unknown) => boolean
}

export interface InstalledNodeSettings extends NodeSettingsPort {
  /** What every value reads as now. */
  readonly view: () => NodeValues
}

/**
 * The settings over `file`. With no file (no profile folder, or a private session handed a folder that is not its own) the values last for the run and nothing is written; `opening` is then the
 * text of the file the folder held, which the session starts from, so a value the person set there reads the same in a private window. A value neither holds reads as the browser's earlier
 * one while `earlier` has one the page has not told: never an earlier value the person left at its default, and never over a value the package holds.
 */
export function createNodeSettings (file: NodeSettingsFile | undefined, say: (line: string) => void = () => {}, opening?: string, earlier?: EarlierSetting): InstalledNodeSettings {
  /** What the person set, by value: a value left out is the default. */
  const own: Partial<Record<NodeValueKey, boolean | string>> = valuesOfFile(file === undefined ? opening : file.read())
  /** The values the page has told: from then on the package's and the page's word is the value, and the browser's earlier copy is read no more. */
  const told = new Set<NodeValueKey>()
  /** An earlier value seen and not yet told. Kept once seen: the browser lets go of its copy as soon as the page holds the value, a moment before the page says it. */
  const pending: Partial<Record<NodeValueKey, boolean | string>> = {}
  const earlierOf = (key: NodeValueKey): boolean | string | undefined => {
    if (key in own || told.has(key)) return undefined
    if (key in pending) return pending[key]
    const value = earlier?.(EARLIER_SETTING_KEYS[key])
    if (!acceptable(key, value) || value === NODE_DEFAULTS[key]) return undefined
    pending[key] = value as boolean | string
    return pending[key]
  }
  const held = (key: NodeValueKey): boolean | string => key in own ? own[key] as boolean | string : NODE_DEFAULTS[key]
  const read = <K extends NodeValueKey>(key: K): NodeValues[K] => (key in own ? own[key] : earlierOf(key) ?? NODE_DEFAULTS[key]) as NodeValues[K]
  const keep = (): boolean => file?.write(JSON.stringify({ version: FILE_VERSION, values: own })) ?? true
  return {
    lookupService: () => read('lookupService'),
    publishRelay: () => read('publishRelay'),
    view: () => ({ lookupService: read('lookupService'), publishRelay: read('publishRelay'), keepAnnounced: read('keepAnnounced') }),
    set: (setting, value) => {
      const key = KEY_OF[setting]
      if (!acceptable(key, value)) return false
      told.add(key)
      delete pending[key]
      if (held(key) === value) return true
      own[key] = value as boolean | string
      if (!keep()) say('[ipfs] a setting of the node was not kept: the file could not be written')
      return true
    }
  }
}
