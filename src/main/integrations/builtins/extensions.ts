// uBlock Origin, the content blocker Orivon installs into a new profile. Its row is the built-in entry of the Extension type: it
// stands for the extension and is never removed, its state is the extension's switch (off while the extension is not installed,
// and a person who removed the extension turns the row on to have it back), and the extension is not installed again unasked.
import { setState } from '../../../integrations/registry-edit.js'
import type { NewBuiltIn, RegistryEdit } from '../../../integrations/registry-edit.js'
import { findEntry } from '../../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../../integrations/registry-model.js'
import { markOf } from './marks.js'

export const UBLOCK_ID = 'builtin:ublock'
/** The extension id the pinned release of uBlock Origin has on every profile. */
export const UBLOCK_EXTENSION_ID = 'fkgkibajhfbepljeaefdnfnegdcjomkh'

/** The built-in rows that stand for an extension the build ships, by the extension each one is. */
const EXTENSION_OF_ROW: ReadonlyMap<string, string> = new Map([[UBLOCK_ID, UBLOCK_EXTENSION_ID]])

/** The extension a built-in row stands for, or undefined for any other row, including the row an installed extension has. */
export const builtInExtensionIdOf = (row: Pick<IntegrationEntry, 'id' | 'builtIn'> | undefined): string | undefined =>
  row !== undefined && row.builtIn ? EXTENSION_OF_ROW.get(row.id) : undefined

/** Whether the build ships this extension, which is then listed as built in wherever its source is. */
export const isBuiltInExtension = (extensionId: string): boolean => [...EXTENSION_OF_ROW.values()].includes(extensionId)

/** The built-in row that stands for an extension the build ships, or undefined for any other extension. */
export function builtInRowOf (extensionId: string): { readonly id: string, readonly key: string } | undefined {
  const id = [...EXTENSION_OF_ROW].find(([, extension]) => extension === extensionId)?.[0]
  return id === undefined ? undefined : { id, key: KEY }
}

/** A built-in extension the build ships that is not installed, as the Extensions list offers it: the row to turn on. */
export interface AbsentBuiltIn {
  readonly id: string
  readonly key: string
  readonly name: string
  /** The id of the bundled mark the row shows, as the rows of the Integrations page carry it. */
  readonly icon: string | undefined
}

/** The built-in extensions that are not among `installed`, each as the row that turns it on. */
export function absentBuiltIns (installed: readonly { readonly id: string }[]): readonly AbsentBuiltIn[] {
  return extensionsSource()
    .filter((row) => !installed.some((extension) => extension.id === EXTENSION_OF_ROW.get(row.id)))
    .map(({ id, key, name }) => ({ id, key, name, icon: markOf(id) }))
}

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
