// The integrations a private session starts with: each installed one the opening profile has not switched off and allows in
// private windows, with the record of what the person accepted for it and the code grants of its own principal. A few small
// files, so the copy is synchronous and runs before anything reads the folder. Never a site's grants (the offering site is
// not the integration), never an integration the switch has not let in. Every integration is copied on its own, because
// Windows may hold a file open in the profile's process: one that cannot be copied is left out and logged, never raised
// (a private window must open whatever happens here).
import { copyFileSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { originHash } from '../../broker/grants/origin-hash.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { serializeInstalled } from '../integrations/entry-codec.js'
import { readStoredGrants, serializeGrants } from '../integrations/grant-store.js'
import { readInstalledEntries } from '../integrations/registry-store.js'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR } from '../integrations/stored-file.js'

export interface PrivateIntegrationsOptions {
  readonly log?: (message: string) => void
  /** Copies one file; a test makes it fail or watches it. */
  readonly copyFile?: (from: string, to: string) => void
}

/** Where a principal keeps its code grants below a profile folder. */
const codesPath = (folder: string, principal: string): string => join(folder, 'grants', originHash(principal), 'codes.json')

function isFile (path: string): boolean {
  try {
    return lstatSync(path).isFile()
  } catch {
    return false
  }
}

function copyOne (from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
  copyFileSync(from, to)
}

/**
 * Gives the private session folder `into` the installed integrations of the profile folder `from` that allow private
 * windows and are not off. Returns the ids copied and never throws. An integration whose code grants cannot be copied is
 * left out whole, and when the files that list the rest cannot be written none is carried over.
 */
export function copyPrivateIntegrations (from: string, into: string, options: PrivateIntegrationsOptions = {}): string[] {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const copy = options.copyFile ?? copyOne
  try {
    const kept = new Map<string, { readonly principal: string, readonly rows: IntegrationEntry[] }>()
    for (const entry of readInstalledEntries(from, log)) {
      if (!allowedInPrivateWindows(entry) || entry.state === 'off' || entry.principal === undefined) continue
      const held = kept.get(entry.id) ?? { principal: entry.principal, rows: [] }
      held.rows.push(entry)
      kept.set(entry.id, held)
    }
    const copiedCodes: string[] = []
    for (const [id, { principal }] of [...kept]) {
      const source = codesPath(from, principal)
      if (!isFile(source)) continue
      const target = codesPath(into, principal)
      try {
        copy(source, target)
        copiedCodes.push(target)
      } catch (error) {
        rmSync(target, { force: true })
        kept.delete(id)
        log(`[private] the code grants of ${id} could not be copied, so it does not run in this private window: ${String(error)}`)
      }
    }
    if (kept.size === 0) return []
    const principals = new Set([...kept.values()].map((held) => held.principal))
    const records = readStoredGrants(from, log).filter((grant) => principals.has(grant.principal))
    try {
      mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      if (records.length > 0) writeFileAtomic(join(into, INTEGRATIONS_DIR, GRANTS_FILE), serializeGrants(records))
      writeFileAtomic(join(into, INTEGRATIONS_DIR, INSTALLED_FILE), serializeInstalled([...kept.values()].flatMap((held) => held.rows)))
    } catch (error) {
      for (const path of [...copiedCodes, join(into, INTEGRATIONS_DIR, GRANTS_FILE)]) rmSync(path, { force: true })
      log(`[private] the integrations could not be listed for this private window, so none runs in it: ${String(error)}`)
      return []
    }
    return [...kept.keys()]
  } catch (error) {
    log(`[private] the integrations could not be copied: ${String(error)}`)
    return []
  }
}
