// The main side's copy of the settings of the IPFS node that the package owns: whether the node may ask a lookup service, the relay a published site is reached through, and whether published
// sites stay announced. The node's page keeps them and reports each change (`../node-report/`); this copy answers the reader's lent lookup switch and gives a private window the profile's values to
// start from. Pure: the file they are kept in is given, so the rules run under plain vitest. Opening a port on the router is not here: that stays the person's choice on the page, and nothing in
// this file can cause a router mapping.
import { FILE_VERSION, KEY_OF, NODE_DEFAULTS, acceptable, valuesOfFile } from '../../node-values.js'
import type { NodeSetting, NodeValueKey, NodeValues } from '../../node-values.js'

export { NODE_DEFAULTS, acceptable, valuesOfFile }
export type { NodeValueKey, NodeValues }

/** Where the values are kept: `read` answers the file's text or nothing, `write` says whether the text was kept. */
export interface NodeSettingsFile {
  readonly read: () => string | undefined
  readonly write: (text: string) => boolean
}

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
 * text of the file the folder held, which the session starts from, so a value the person set there reads the same in a private window.
 */
export function createNodeSettings (file: NodeSettingsFile | undefined, say: (line: string) => void = () => {}, opening?: string): InstalledNodeSettings {
  /** What the person set, by value: a value left out is the default. */
  const own: Partial<Record<NodeValueKey, boolean | string>> = valuesOfFile(file === undefined ? opening : file.read())
  const read = <K extends NodeValueKey>(key: K): NodeValues[K] => (key in own ? own[key] : NODE_DEFAULTS[key]) as NodeValues[K]
  const keep = (): boolean => file?.write(JSON.stringify({ version: FILE_VERSION, values: own })) ?? true
  return {
    lookupService: () => read('lookupService'),
    publishRelay: () => read('publishRelay'),
    view: () => ({ lookupService: read('lookupService'), publishRelay: read('publishRelay'), keepAnnounced: read('keepAnnounced') }),
    set: (setting, value) => {
      const key = KEY_OF[setting]
      if (!acceptable(key, value)) return false
      if (read(key) === value) return true
      own[key] = value as boolean | string
      if (!keep()) say('[ipfs] a setting of the node was not kept: the file could not be written')
      return true
    }
  }
}
