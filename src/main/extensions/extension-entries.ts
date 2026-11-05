// The row each installed extension has in the registry of integrations (`../integrations/`): added when the install lands, switched
// with the extension, and removed with it. The extension's own registry (`./registry-runner.ts`) stays the record of what is installed;
// the row is how the rest of the browser lists it beside the other integrations, so a refused or failed change here is logged and
// never undoes or blocks an install, a switch or a removal. The row is not written to the integrations files: it lives as long as the
// process, and `restoreExtensionEntries` puts each back at the next start from the extension registry. An extension the build ships
// (uBlock Origin) has its built-in row (`builtin:ublock`) instead of a second one: the row goes on with its install and switch, off with
// its switch and removal, and stays.
import { addExtension, remove, setState } from '../../integrations/registry-edit.js'
import { builtInRowOf } from '../integrations/builtins/extensions.js'
import type { RegistryChange } from '../integrations/integrations-service.js'
import type { IntegrationsService } from '../integrations/integrations-service.js'
import type { ExtensionFacts } from './extensions-view.js'
import { readExtensionFacts } from './extensions-view-runner.js'
import type { InstalledExtension } from './registry.js'
import { carrierOf } from './revoked-extensions.js'

const KEY = 'extension'
export const principalOf = (id: string): string => `chrome-extension://${id}`

/** What the row says of an extension just installed or updated. */
export interface ExtensionEntry {
  readonly id: string
  /** The name the person reads: the manifest's, with a message reference resolved. */
  readonly name: string
  readonly installedAt: number
  /** The codes its manifest asks for. */
  readonly codes: readonly string[]
  /** The site and the file's hash of a copy a Web3site carries: what the revocation list names the extension by. */
  readonly carrier?: { readonly origin: string, readonly hash: string }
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
export function createExtensionEntries (service: () => Pick<IntegrationsService, 'change' | 'privateSession' | 'revocationFor'> | undefined, log: (message: string) => void = (message) => { console.warn(message) }): ExtensionEntries {
  /** A row that is not there is nothing to log: only a row that exists and could not change is. */
  const apply = (what: string, edit: RegistryChange): void => {
    const held = service()
    if (held === undefined || held.privateSession) return
    try {
      const result = held.change(edit)
      if (!result.ok && result.reason !== 'unknown-entry') log(`[extensions] the row of ${what} was not kept in the registry of integrations: ${result.reason}`)
    } catch (error) {
      log(`[extensions] the row of ${what} was not kept in the registry of integrations: ${String(error)}`)
    }
  }
  /** The edit of a switch: on the built-in row when the extension is one the build ships, else on the extension's own row. */
  const switched = (id: string, enabled: boolean): RegistryChange => (rows) => setState(rows, builtInRowOf(id) ?? { id: principalOf(id), key: KEY }, enabled ? 'on' : 'off')
  /** Whether the list names the copy a site carries. Its row is then added off: the registry refuses any change that leaves a named row running. */
  const named = (entry: ExtensionEntry): boolean =>
    entry.carrier !== undefined && service()?.revocationFor({ origin: entry.carrier.origin, hashes: [entry.carrier.hash], codes: [] }) !== undefined
  return {
    record: (entry) => {
      if (builtInRowOf(entry.id) !== undefined) apply(entry.id, switched(entry.id, true))
      else apply(entry.id, (rows) => addExtension(rows, { id: entry.id, name: entry.name, uses: entry.codes.map((code) => ({ code })), installedAt: entry.installedAt, ...(entry.carrier === undefined ? {} : { carrier: entry.carrier }), ...(named(entry) ? { off: true } : {}) }))
    },
    // A built-in row is never removed: the extension's going leaves it off.
    forget: (id) => { apply(id, builtInRowOf(id) === undefined ? (rows) => remove(rows, { id: principalOf(id), key: KEY }) : switched(id, false)) },
    setEnabled: (id, enabled) => { apply(id, switched(id, enabled)) }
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
    const carrier = carrierOf(extension.source)
    entries.record({ id: extension.id, name: facts.resolvedName === '' ? extension.name : facts.resolvedName, installedAt: extension.installedAt, codes: facts.manifestFacts?.requestedCodes ?? [], ...(carrier === undefined ? {} : { carrier }) })
    if (!extension.enabled) entries.setEnabled(extension.id, false)
  }
}
