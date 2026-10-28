// uBlock Origin, the content blocker Orivon installs into a new profile. Its row stands for the extension and is never
// removed: its state is the extension's switch, and off while the extension is not installed.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'

export const UBLOCK_ID = 'builtin:ublock'
/** The extension id the pinned release of uBlock Origin has on every profile. */
export const UBLOCK_EXTENSION_ID = 'fkgkibajhfbepljeaefdnfnegdcjomkh'

/** The extensions of this profile, read and never installed or changed. */
export interface ExtensionFacts {
  readonly list: () => readonly { readonly id: string, readonly enabled: boolean }[]
}

const KEY = 'extension'

export const extensionsSource = (): readonly NewBuiltIn[] =>
  [{ builtIn: true, id: UBLOCK_ID, type: 'extension', key: KEY, name: 'uBlock Origin', installedAt: 0 }]

/** The row is on while the extension is installed and enabled, and off otherwise, so an extension taken away leaves the row off. */
export function followExtensions (facts: ExtensionFacts): (entries: readonly IntegrationEntry[]) => RegistryEdit {
  return (entries) => {
    const ref = { id: UBLOCK_ID, key: KEY }
    if (findEntry(entries, ref) === undefined) return { ok: true, entries }
    const enabled = facts.list().some((extension) => extension.id === UBLOCK_EXTENSION_ID && extension.enabled)
    return setState(entries, ref, enabled ? 'on' : 'off')
  }
}
