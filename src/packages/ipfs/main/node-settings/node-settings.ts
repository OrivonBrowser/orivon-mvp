// The settings of the IPFS node that the package owns: whether the node may ask a lookup service, the relay a published site is reached through, and whether published
// sites stay announced. Pure: the file they are kept in is given, so the rules run under plain vitest. Opening a port on the router is not here: that stays the person's
// choice in the browser, and nothing in this file can cause a router mapping.
import type { EarlierSettings, NodeSetting, NodeSettingsPort } from '../../../../main/announce/node-settings-hook.js'
import { FILE_VERSION, KEY_OF, NODE_DEFAULTS, NODE_VALUE_KEYS, acceptable, valuesOfFile } from '../../node-values.js'
import type { NodeValueKey, NodeValues } from '../../node-values.js'

export { NODE_DEFAULTS, acceptable, valuesOfFile }
export type { NodeValueKey, NodeValues }

/** The settings of the browser an earlier version kept each of these in. The browser forgets its copy once this package holds the value. */
export const EARLIER_KEYS: Readonly<Record<NodeValueKey, string>> = {
  lookupService: 'web3.ipfsLookupService',
  publishRelay: 'web3.ipfsPublishRelay',
  keepAnnounced: 'web3.ipfsKeepAnnounced'
}

const KEYS = NODE_VALUE_KEYS
const SETTING_OF: Readonly<Record<NodeValueKey, NodeSetting>> = { lookupService: 'lookupService', publishRelay: 'relay', keepAnnounced: 'announce' }

/** Where the values are kept: `read` answers the file's text or nothing, `write` says whether the text was kept. */
export interface NodeSettingsFile {
  readonly read: () => string | undefined
  readonly write: (text: string) => boolean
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
  const listeners = new Set<(setting: NodeSetting) => void>()
  const read = <K extends NodeValueKey>(key: K): NodeValues[K] => (key in own ? own[key] : NODE_DEFAULTS[key]) as NodeValues[K]
  const keep = (): boolean => file?.write(JSON.stringify({ version: FILE_VERSION, values: own })) ?? true
  return {
    lookupService: () => read('lookupService'),
    publishRelay: () => read('publishRelay'),
    keepAnnounced: () => read('keepAnnounced'),
    view: () => ({ lookupService: read('lookupService'), publishRelay: read('publishRelay'), keepAnnounced: read('keepAnnounced') }),
    set: (setting, value) => {
      const key = KEY_OF[setting]
      if (!acceptable(key, value)) return false
      if (read(key) === value) return true
      own[key] = value as boolean | string
      if (!keep()) say('[ipfs] a setting of the node was not kept: the file could not be written')
      for (const listener of [...listeners]) listener(setting)
      return true
    },
    onChange: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    carryEarlier: (earlier: EarlierSettings) => {
      // A value the person set here is never replaced, and one the earlier version left at its default is not carried: a default stays a default, and a switch that was Off stays Off.
      const moved = KEYS.filter((key) => !(key in own) && acceptable(key, earlier.get(EARLIER_KEYS[key])) && earlier.get(EARLIER_KEYS[key]) !== NODE_DEFAULTS[key])
      if (moved.length === 0) return
      for (const key of moved) own[key] = earlier.get(EARLIER_KEYS[key]) as boolean | string
      // Without a file the values are held for the run and the browser keeps its copy; with one, the copy is forgotten only once this file holds the values.
      if (file === undefined) return
      if (!keep()) {
        for (const key of moved) delete own[key]
        say('[ipfs] the earlier settings of the node were not carried: the file could not be written')
        return
      }
      for (const key of moved) earlier.reset(EARLIER_KEYS[key])
      say(`[ipfs] the earlier settings of the node were carried into the package (${moved.map((key) => SETTING_OF[key]).join(', ')})`)
    }
  }
}
