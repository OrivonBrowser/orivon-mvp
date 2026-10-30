// The row each installed extension has in the registry of integrations (`../integrations/`): added when the install lands, switched
// with the extension, and removed with it. The extension's own registry (`./registry-runner.ts`) stays the record of what is installed;
// the row is how the rest of the browser lists it beside the other integrations, so a refused or failed change here is logged and
// never undoes or blocks an install, a switch or a removal. The row is not written to the integrations files: it lives as long as the
// process, and `restoreExtensionEntries` puts each back at the next start from the extension registry. uBlock Origin is the built-in
// row's own (`builtin:ublock`), so it gets no second one.
import { addExtension, remove, setState } from '../../integrations/registry-edit.js'
import { UBLOCK_EXTENSION_ID } from '../integrations/builtins/extensions.js'
import type { RegistryChange } from '../integrations/integrations-service.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { ExtensionFacts } from './extensions-view.js'
import { readExtensionFacts } from './extensions-view-runner.js'
import type { InstalledExtension } from './registry.js'

const KEY = 'extension'
const principalOf = (id: string): string => `chrome-extension://${id}`

/** What the row says of an extension just installed or updated. */
export interface ExtensionEntry {
  readonly id: string
  /** The name the person reads: the manifest's, with a message reference resolved. */
  readonly name: string
  readonly installedAt: number
  /** The codes its manifest asks for. */
  readonly codes: readonly string[]
}

export interface ExtensionEntries {
  /** Adds the row, or renames the one the extension has and updates what it uses. Never throws. */
  record (entry: ExtensionEntry): void
  /** Removes the row. Never throws. */
  forget (id: string): void
  /** Puts the row on or off with the extension's own switch. Never throws. */
  setEnabled (id: string, enabled: boolean): void
}

/** `service` is read at each change: the registry is published after the extensions start, so an install before that finds none and the start puts every row back. */
export function createExtensionEntries (service: () => Pick<IntegrationsService, 'change' | 'privateSession'> | undefined, log: (message: string) => void = (message) => { console.warn(message) }): ExtensionEntries {
  /** An extension with no row (one installed before rows existed, or the built-in one) is nothing to log: only a row that exists and could not change is. */
  const apply = (what: string, edit: RegistryChange): void => {
    if (what === UBLOCK_EXTENSION_ID) return
    const held = service()
    if (held === undefined || held.privateSession) return
    try {
      const result = held.change(edit)
      if (!result.ok && result.reason !== 'unknown-entry') log(`[extensions] the row of ${what} was not kept in the registry of integrations: ${result.reason}`)
    } catch (error) {
      log(`[extensions] the row of ${what} was not kept in the registry of integrations: ${String(error)}`)
    }
  }
  return {
    record: (entry) => { apply(entry.id, (rows) => addExtension(rows, { id: entry.id, name: entry.name, uses: entry.codes.map((code) => ({ code })), installedAt: entry.installedAt })) },
    forget: (id) => { apply(id, (rows) => remove(rows, { id: principalOf(id), key: KEY })) },
    setEnabled: (id, enabled) => { apply(id, (rows) => setState(rows, { id: principalOf(id), key: KEY }, enabled ? 'on' : 'off')) }
  }
}

/** Puts back the row of every installed extension, after a start: the name as the person reads it, the codes the manifest asks for, and the switch the extension is at. */
export async function restoreExtensionEntries (
  entries: ExtensionEntries,
  installed: readonly InstalledExtension[],
  read: (entry: Pick<InstalledExtension, 'path' | 'name'>) => Promise<ExtensionFacts> = readExtensionFacts
): Promise<void> {
  for (const extension of installed) {
    const facts = await read(extension)
    entries.record({ id: extension.id, name: facts.resolvedName === '' ? extension.name : facts.resolvedName, installedAt: extension.installedAt, codes: facts.manifestFacts?.requestedCodes ?? [] })
    if (!extension.enabled) entries.setEnabled(extension.id, false)
  }
}
