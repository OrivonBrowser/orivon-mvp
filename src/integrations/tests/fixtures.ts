import type { Integration, IntegrationType } from '../../contracts/index.js'
import { add } from '../registry-edit.js'
import type { NewBuiltIn, NewInstalled, RegistryEdit, RegistryReplacement } from '../registry-edit.js'
import type { IntegrationEntry } from '../registry-model.js'

export const ORIGIN = 'https://site.example'
export const HASH = 'a'.repeat(64)

/** The id an installed row gets: the offering origin, then the declaration's id. */
export const installedId = (declarationId: string, origin = ORIGIN): string => `${origin}#${declarationId}`

export function builtIn (name: string, type: IntegrationType, key: string, extra: Partial<NewBuiltIn> = {}): NewBuiltIn {
  return { builtIn: true, id: `builtin:${name}`, type, key, name: name.toUpperCase(), installedAt: 1, ...extra }
}

export function installed (declaration: Integration, key: string, extra: Partial<NewInstalled> = {}): NewInstalled {
  return { builtIn: false, origin: ORIGIN, declaration, declarationHash: HASH, key, installedAt: 2, ...extra }
}

/** The entries after an edit that must have been accepted. */
export function accepted (edit: RegistryEdit | RegistryReplacement): readonly IntegrationEntry[] {
  if (!edit.ok) throw new Error(`refused: ${edit.reason}`)
  return edit.entries
}

/** The entries after an edit, or `current` when the edit was refused. */
export function orElse (edit: RegistryEdit | RegistryReplacement, current: readonly IntegrationEntry[]): readonly IntegrationEntry[] {
  return edit.ok ? edit.entries : current
}

/** The entries after adding each of `inputs` in turn. */
export function seeded (...inputs: Array<NewBuiltIn | NewInstalled>): readonly IntegrationEntry[] {
  return inputs.reduce<readonly IntegrationEntry[]>((entries, input) => accepted(add(entries, input)), [])
}

export const cryptoDeclaration = (id: string, codes: readonly string[]): Integration => ({ type: 'crypto', id, name: id.toUpperCase(), codes })
export const nodeDeclaration = (id: string, codes: readonly string[]): Integration => ({ type: 'network-node', id, name: id.toUpperCase(), codes })
export const addressListDeclaration = (id: string, codes: readonly string[]): Integration => ({ type: 'address-list', id, name: id.toUpperCase(), codes })
