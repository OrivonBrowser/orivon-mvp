// The node's settings, kept in this page's own storage: whether the node may ask a lookup service, the relay a published site is reached through, and whether published sites stay
// announced. The page is their keeper: it answers the package's own page, which reads and changes them over a channel of this origin (`settings-channel.ts`), and reads the lookup-service
// switch itself when it starts the node. The rules for what each takes are the package's (`../node-values.ts`). The values are kept as one text in the storage; the file an earlier version kept
// in the profile arrives once, from the browser's offer (`../earlier-node.ts` names nothing of it), and never replaces a value the person already set here.
import type { NodeSetting } from '../../../main/announce/node-settings-hook.js'
import { FILE_VERSION, KEY_OF, NODE_DEFAULTS, NODE_VALUE_KEYS, acceptable, valuesOfFile } from '../node-values.js'
import type { NodeValueKey, NodeValues } from '../node-values.js'

/** The name the values are kept under in the page's storage. */
export const SETTINGS_KEY = 'node-settings'

/** What the store needs of the storage: one text. */
export interface SettingsStorage {
  readonly getItem: (key: string) => string | null
  readonly setItem: (key: string, value: string) => void
}

export interface NodeSettingsStore {
  /** What every value reads as now: the person's, or the default. */
  readonly view: () => NodeValues
  /** Keeps `value` for `setting`; false when the value is not one the setting takes or the storage refused it. */
  readonly set: (setting: NodeSetting, value: unknown) => boolean
  /** Takes the values an earlier file held, for every value the person has not set here. False when the storage refused them; a text that holds none is taken as nothing. */
  readonly take: (text: string) => boolean
}

export function createNodeSettingsStore (storage: SettingsStorage): NodeSettingsStore {
  const own = (): Partial<Record<NodeValueKey, boolean | string>> => valuesOfFile(storage.getItem(SETTINGS_KEY) ?? undefined)
  const keep = (values: Partial<Record<NodeValueKey, boolean | string>>): boolean => {
    try {
      storage.setItem(SETTINGS_KEY, JSON.stringify({ version: FILE_VERSION, values }))
      return true
    } catch {
      return false
    }
  }
  return {
    view: () => {
      const held = own()
      return { lookupService: (held.lookupService ?? NODE_DEFAULTS.lookupService) as boolean, publishRelay: (held.publishRelay ?? NODE_DEFAULTS.publishRelay) as string, keepAnnounced: (held.keepAnnounced ?? NODE_DEFAULTS.keepAnnounced) as boolean }
    },
    set: (setting, value) => {
      const key = KEY_OF[setting]
      if (!acceptable(key, value)) return false
      return keep({ ...own(), [key]: value as boolean | string })
    },
    take: (text) => {
      const earlier = valuesOfFile(text)
      const held = own()
      const moved = NODE_VALUE_KEYS.filter((key) => !(key in held) && key in earlier)
      if (moved.length === 0) return true
      return keep({ ...held, ...Object.fromEntries(moved.map((key) => [key, earlier[key]])) })
    }
  }
}
