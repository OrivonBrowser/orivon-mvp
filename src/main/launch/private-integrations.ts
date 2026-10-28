// The integrations a private session starts with: each installed one the opening profile has not switched off and allows in
// private windows, with the record of what the person accepted for it, the code grants of its own principal and the bundle of
// its site that it runs from. A few small files, so the copy is synchronous and runs before anything reads the folder. Never a
// site's grants (the offering site is not the integration), never an integration the switch has not let in. Every integration
// is copied on its own, because Windows may hold a file open in the profile's process: one that cannot be copied is left out
// and logged, never raised (a private window must open whatever happens here).
import { copyFileSync, cpSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { originHash } from '../../broker/grants/origin-hash.js'
import { allowedInPrivateWindows } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { bundleFolder } from '../integrations/bundle-folder.js'
import { serializeInstalled } from '../integrations/entry-codec.js'
import { readStoredGrants, serializeGrants } from '../integrations/grant-store.js'
import { readInstalledEntries } from '../integrations/registry-store.js'
import { GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, REVOCATIONS_FILE } from '../integrations/stored-file.js'

export interface PrivateIntegrationsOptions {
  readonly log?: (message: string) => void
  /** Copies one file; a test makes it fail or watches it. */
  readonly copyFile?: (from: string, to: string) => void
  /** Copies one folder with everything in it; a test makes it fail or watches it. */
  readonly copyFolder?: (from: string, to: string) => void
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

function isFolder (path: string): boolean {
  try {
    return lstatSync(path).isDirectory()
  } catch {
    return false
  }
}

function copyOne (from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
  copyFileSync(from, to)
}

/** A bundle's folder without what a download left half done (`staging`) and without any link. */
function copyBundle (from: string, to: string): void {
  mkdirSync(dirname(to), { recursive: true, mode: 0o700 })
  cpSync(from, to, {
    recursive: true,
    force: true,
    filter: (source) => !(dirname(source) === from && basename(source) === 'staging') && !lstatSync(source).isSymbolicLink()
  })
}

/** The newest revocation list the profile fetched, so a private session turns off what the profile does. Without it the session starts on the build's list. */
function copyRevocations (from: string, into: string, copy: (from: string, to: string) => void, log: (message: string) => void): void {
  const source = join(from, INTEGRATIONS_DIR, REVOCATIONS_FILE)
  if (!isFile(source)) return
  const target = join(into, INTEGRATIONS_DIR, REVOCATIONS_FILE)
  try {
    copy(source, target)
  } catch (error) {
    rmSync(target, { force: true })
    log(`[private] the revocation list could not be copied, so this private window starts on the list the build carries: ${String(error)}`)
  }
}

/**
 * Gives the private session folder `into` the installed integrations of the profile folder `from` that allow private
 * windows and are not off, and the revocation list the profile fetched. Returns the ids copied and never throws. An integration
 * whose code grants cannot be copied is left out whole, and when the files that list the rest cannot be written none is carried over.
 */
export function copyPrivateIntegrations (from: string, into: string, options: PrivateIntegrationsOptions = {}): string[] {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const copy = options.copyFile ?? copyOne
  const copyFolder = options.copyFolder ?? copyBundle
  try {
    copyRevocations(from, into, copy, log)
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
    const stored = readStoredGrants(from, log)
    const copiedBundles: string[] = []
    const needing = new Map<string, string[]>()
    for (const [id, { principal }] of kept) {
      const record = stored.find((grant) => grant.principal === principal)
      if (record?.bundleHash !== undefined) needing.set(record.origin, [...(needing.get(record.origin) ?? []), id])
    }
    for (const [origin, ids] of needing) {
      const source = bundleFolder(from, origin)
      const target = bundleFolder(into, origin)
      try {
        if (!isFolder(source)) throw new Error('there is no folder')
        copyFolder(source, target)
        copiedBundles.push(target)
      } catch (error) {
        rmSync(target, { recursive: true, force: true })
        for (const id of ids) {
          const principal = kept.get(id)?.principal
          if (principal !== undefined) rmSync(codesPath(into, principal), { force: true })
          kept.delete(id)
        }
        log(`[private] the files of ${origin} could not be copied, so ${ids.join(', ')} does not run in this private window: ${String(error)}`)
      }
    }
    if (kept.size === 0) return []
    const principals = new Set([...kept.values()].map((held) => held.principal))
    const records = stored.filter((grant) => principals.has(grant.principal))
    try {
      mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      if (records.length > 0) writeFileAtomic(join(into, INTEGRATIONS_DIR, GRANTS_FILE), serializeGrants(records))
      writeFileAtomic(join(into, INTEGRATIONS_DIR, INSTALLED_FILE), serializeInstalled([...kept.values()].flatMap((held) => held.rows)))
    } catch (error) {
      for (const path of [...copiedCodes, ...copiedBundles, join(into, INTEGRATIONS_DIR, GRANTS_FILE)]) rmSync(path, { recursive: true, force: true })
      log(`[private] the integrations could not be listed for this private window, so none runs in it: ${String(error)}`)
      return []
    }
    return [...kept.keys()]
  } catch (error) {
    log(`[private] the integrations could not be copied: ${String(error)}`)
    return []
  }
}
