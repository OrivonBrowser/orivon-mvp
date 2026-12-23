// The integrations a private session starts with: each installed one the opening profile has not switched off and allows in
// private windows, with the record of what the person accepted for it, the code grants of its own principal, the capability grants the
// ledger holds for that principal (the kinds and their patterns, never the paths a person picked) and the bundle of its site that it
// runs from. A few small files, so the copy is synchronous and runs before anything reads the folder. Never a site's grants (the offering site is not the integration), never an integration the switch has not let in. Every integration
// is copied on its own, because Windows may hold a file open in the profile's process: one that cannot be copied is left out
// and logged, never raised (a private window must open whatever happens here). An Account that keeps its keys in its own storage takes
// a copy of that storage along, so the same keys sign in the private window and are gone with the session; one whose storage cannot
// be copied stays out. The dashboard in use is carried only while the profile still holds the list grant it was chosen with, because
// the private window gives that grant to it in memory. The first public key each Account answered travels too, so the window holds
// the Account to the same keys (a file of them that cannot be copied becomes a file the window cannot use, so it trusts none), and the folder
// the copies were taken from is recorded, so the session can end a copy when the profile ends the original (`../integrations/private-follow.ts`).
// The names the profile's packages were added under travel with them.
// The file that lists them also names each exclusive group whose active installed row stayed behind, so the built-in beside it stands in there and nowhere else,
// and each Account row the person did not allow in private windows, so the window can say that it is not available there.
import { copyFileSync, cpSync, lstatSync, mkdirSync, rmSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { nodeCodeGrantStorage } from '../../broker/grants/node-code-grant-storage.js'
import { nodeLedgerStorage } from '../../broker/grants/node-ledger-storage.js'
import { originHash } from '../../broker/grants/origin-hash.js'
import { resolveAssetPath } from '../../loader/cache/node-storage.js'
import { entryCanonicalPath } from '../../loader/fetch/asset.js'
import { allowedInPrivateWindows, groupOf } from '../../integrations/registry-model.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { holdsListGrant } from '../newtab/list-grant.js'
import { hostPartition } from '../integration-host/host-partition.js'
import { bundleFolder } from '../integrations/bundle-folder.js'
import { serializeInstalled } from '../integrations/entry-codec.js'
import type { GroupRef } from '../integrations/entry-codec.js'
import { readStoredGrants, serializeGrants } from '../integrations/grant-store.js'
import { PACKAGE_NAMES_FILE } from '../integrations/package-names.js'
import { PRIVATE_SOURCE_FILE, readPrivateSource, writePrivateSource } from '../integrations/private-follow.js'
import { readInstalledFile } from '../integrations/registry-store.js'
import type { InstalledFile } from '../integrations/registry-store.js'
import { ACCOUNT_KEYS_FILE, ACCOUNT_KEYS_NOT_COPIED, GRANTS_FILE, INSTALLED_FILE, INTEGRATIONS_DIR, PAGE_DOORS_FILE, REVOCATIONS_FILE, WALLET_DIR } from '../integrations/stored-file.js'

export interface PrivateIntegrationsOptions {
  readonly log?: (message: string) => void
  /** Copies one file; a test makes it fail or watches it. */
  readonly copyFile?: (from: string, to: string) => void
  /** Copies one folder with everything in it; a test makes it fail or watches it. */
  readonly copyFolder?: (from: string, to: string) => void
  /** Copies the storage folders of an Account's host; a test makes it fail or watches it. */
  readonly copyStorage?: (from: string, to: string) => void
  /** Copies the ledger's capability grants of one principal; a test makes it fail or watches it. */
  readonly copyRows?: (from: string, into: string, principal: string) => void
}

/** Where a bundle's folder keeps the record of what is pinned, and the pinned files. */
const PIN_FILE = 'pin.json'
const CODE_FOLDER = 'code'

/** What of a host's session folder an Account's keys can live in: its databases and files, never its cookies, caches or worker registrations. */
const STORAGE_FOLDERS = ['Local Storage', 'IndexedDB', 'File System'] as const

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

/** The capability grants the profile's ledger holds for `principal`, put in the session's ledger: the kinds and the patterns each is granted over, which the session's broker restores against the declaration as the profile's does. Throws when they cannot be written. */
function copyLedgerRows (from: string, into: string, principal: string): void {
  const rows = nodeLedgerStorage(from).readGrants(principal)
  if (rows !== undefined && Object.keys(rows).length > 0) nodeLedgerStorage(into).writeGrants(principal, rows)
}

/** Takes back what `copyLedgerRows` wrote for `principal`; a folder that cannot be touched holds nothing of it. */
function dropLedgerRows (into: string, principal: string): void {
  try {
    nodeLedgerStorage(into).deleteGrants(principal)
  } catch {
    // Nothing was written there, or it cannot be removed: the session lists no row for this principal either way.
  }
}

/** Where the host of an installed Account keeps its session below a profile folder; null for one whose origin keeps nothing on disk. */
function storagePath (folder: string, entry: IntegrationEntry): string | null {
  const declaration = entry.declaration
  if (entry.type !== 'account' || entry.builtIn || entry.origin === undefined || declaration === undefined) return null
  const partition = hostPartition(entry.origin, declaration.id)
  return partition === null || !partition.startsWith('persist:') ? null : join(folder, 'Partitions', partition.slice('persist:'.length))
}

/** The storage folders of one session folder, without the `LOCK` files a running profile holds and without any link. */
function copyStorageFolders (from: string, to: string): void {
  for (const name of STORAGE_FOLDERS) {
    const source = join(from, name)
    if (!isFolder(source)) continue
    mkdirSync(dirname(join(to, name)), { recursive: true, mode: 0o700 })
    cpSync(source, join(to, name), { recursive: true, force: true, filter: (path) => basename(path) !== 'LOCK' && !lstatSync(path).isSymbolicLink() })
  }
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

/** The names the profile's packages were added under, so a private session shows a package as the profile does. Without them every package is named by its site. */
function copyPackageNames (from: string, into: string, copy: (from: string, to: string) => void, log: (message: string) => void): void {
  const source = join(from, INTEGRATIONS_DIR, PACKAGE_NAMES_FILE)
  if (!isFile(source)) return
  const target = join(into, INTEGRATIONS_DIR, PACKAGE_NAMES_FILE)
  try {
    copy(source, target)
  } catch (error) {
    rmSync(target, { force: true })
    log(`[private] the names of packages could not be copied, so this private window names each package by its site: ${String(error)}`)
  }
}

/** The names pages find coins under (`../wallet/page-doors.ts`), whatever a Crypto's own private switch says: a private window that offered fewer names would be told apart by its pages. */
function copyPageDoors (from: string, into: string, copy: (from: string, to: string) => void, log: (message: string) => void): void {
  const source = join(from, INTEGRATIONS_DIR, PAGE_DOORS_FILE)
  if (!isFile(source)) return
  const target = join(into, INTEGRATIONS_DIR, PAGE_DOORS_FILE)
  try {
    copy(source, target)
  } catch (error) {
    rmSync(target, { force: true })
    log(`[private] the names pages find coins under could not be copied, so this private window offers its own: ${String(error)}`)
  }
}

/** Whether `entry` is the dashboard in use and its site no longer holds the integration list in the profile: it stays behind, as a private window would otherwise give back a grant the person took away. */
function lacksListGrant (from: string, entry: IntegrationEntry, log: (message: string) => void): boolean {
  if (entry.type !== 'dashboard' || entry.state !== 'on' || entry.origin === undefined) return false
  // A file that could not be read says nothing of the list, so the dashboard stays behind as it does when its site holds none.
  try {
    if (holdsListGrant(nodeCodeGrantStorage(from).read(entry.origin))) return false
  } catch {
    // Left to the line below.
  }
  log(`[private] ${entry.id} is the dashboard in use but its site does not hold the integration list, so it does not run in this private window`)
  return true
}

/** Whether there is nothing at `path`, a file, or something else (a link, a folder, a place that cannot be looked at). */
function kindOf (path: string): 'absent' | 'file' | 'other' {
  try {
    return lstatSync(path).isFile() ? 'file' : 'other'
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'absent' : 'other'
  }
}

/**
 * The first key each installed Account answered, so a private window holds an Account to the keys the profile does. Returns the copy, or undefined when the profile has no file.
 * A file that is there and cannot be copied (a link, a folder, a file held open) is given as a file the window reads as unusable: it then trusts no Account key, never the first
 * one it is answered. Throws when not even that can be written.
 */
function copyAccountKeys (from: string, into: string, copy: (from: string, to: string) => void, log: (message: string) => void): string | undefined {
  const source = join(from, WALLET_DIR, ACCOUNT_KEYS_FILE)
  const found = kindOf(source)
  if (found === 'absent') return undefined
  const target = join(into, WALLET_DIR, ACCOUNT_KEYS_FILE)
  if (found === 'file') {
    try {
      copy(source, target)
      return target
    } catch (error) {
      rmSync(target, { force: true })
      log(`[private] the keys installed Accounts answered first could not be copied, so this private window trusts no Account key: ${String(error)}`)
    }
  } else {
    log('[private] the keys installed Accounts answered first are kept in something that is not a file, so this private window trusts no Account key')
  }
  mkdirSync(dirname(target), { recursive: true, mode: 0o700 })
  writeFileAtomic(target, ACCOUNT_KEYS_NOT_COPIED)
  return target
}

/** The Account rows a private window leaves out because the person did not allow them there, with those the source already lists as left out (a private session's own copy carries them on). A row that is off is not named: it is off everywhere. */
function accountsLeftOut (source: InstalledFile): IntegrationEntry[] {
  const own = source.entries.filter((entry) => entry.type === 'account' && entry.widget === undefined && entry.state !== 'off' && !allowedInPrivateWindows(entry))
  return [...own, ...(source.leftOut ?? [])]
}

/**
 * The pin record and the icon files of each site whose left-out Account names an icon, so the window that lists the Account as not available there draws the icon its package carries, read through the one icon path
 * (the letter tile when they are not there). Nothing else of the bundle travels, and no grant or code of the Account: the window runs nothing of it. Returns the folders made; a site whose files cannot be copied is drawn with the letter tile.
 */
function copyLeftOutIcons (from: string, into: string, leftOut: readonly IntegrationEntry[], copy: (from: string, to: string) => void, log: (message: string) => void): string[] {
  const icons = new Map<string, Set<string>>()
  for (const { origin, declaration } of leftOut) {
    if (origin !== undefined && declaration?.icon !== undefined) icons.set(origin, (icons.get(origin) ?? new Set()).add(declaration.icon))
  }
  const made: string[] = []
  for (const [origin, declared] of icons) {
    const source = bundleFolder(from, origin)
    const target = bundleFolder(into, origin)
    if (!isFile(join(source, PIN_FILE)) || isFolder(target)) continue
    try {
      copy(join(source, PIN_FILE), join(target, PIN_FILE))
      mkdirSync(join(target, CODE_FOLDER), { recursive: true, mode: 0o700 })
      for (const path of declared) {
        const canonical = entryCanonicalPath(origin, path)
        if (canonical === null) continue
        const file = resolveAssetPath(join(source, CODE_FOLDER), canonical)
        if (isFile(file)) copy(file, resolveAssetPath(join(target, CODE_FOLDER), canonical))
      }
      made.push(target)
    } catch (error) {
      rmSync(target, { recursive: true, force: true })
      log(`[private] the icon of the Account of ${origin} could not be copied, so it is drawn without it in this private window: ${String(error)}`)
    }
  }
  return made
}

/** The exclusive groups whose active installed row is not in the copy, with those the source already names (a private session's own copies carry them on). */
function groupsLeftOut (source: InstalledFile, kept: ReadonlyMap<string, { readonly rows: readonly IntegrationEntry[] }>): GroupRef[] {
  const left = source.entries.filter((entry) => entry.state === 'on' && groupOf(entry.type, entry.key) === 'exclusive' && kept.get(entry.id)?.rows.includes(entry) !== true)
  return [...new Map([...source.handBack, ...left].map((group) => [`${group.type}\n${group.key}`, { type: group.type, key: group.key }])).values()]
}

/**
 * Gives the private session folder `into` the installed integrations of the profile folder `from` that allow private
 * windows and are not off, and the revocation list the profile fetched. Returns the ids copied and never throws. An integration
 * whose code grants cannot be copied is left out whole, and when the files that list the rest cannot be written none is carried over.
 * The file also names the exclusive groups whose active row stayed behind; a group the person left with nothing active is not named.
 */
export function copyPrivateIntegrations (from: string, into: string, options: PrivateIntegrationsOptions = {}): string[] {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const copy = options.copyFile ?? copyOne
  const copyFolder = options.copyFolder ?? copyBundle
  const copyStorage = options.copyStorage ?? copyStorageFolders
  const copyRows = options.copyRows ?? copyLedgerRows
  try {
    copyRevocations(from, into, copy, log)
    copyPackageNames(from, into, copy, log)
    copyPageDoors(from, into, copy, log)
    const kept = new Map<string, { readonly principal: string, readonly rows: IntegrationEntry[] }>()
    const installed = readInstalledFile(from, log)
    // A widget row has no principal, grants or bundle: it is a page of its site, so it is carried as the row it is (a private window shows it only when the person let it in).
    const widgets = installed.entries.filter((entry) => entry.widget !== undefined && entry.state !== 'off' && allowedInPrivateWindows(entry))
    for (const entry of installed.entries) {
      if (entry.widget !== undefined || !allowedInPrivateWindows(entry) || entry.state === 'off' || entry.principal === undefined) continue
      if (lacksListGrant(from, entry, log)) continue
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
    for (const [id, held] of [...kept]) {
      const row = held.rows[0]
      const source = row === undefined ? null : storagePath(from, row)
      const target = row === undefined ? null : storagePath(into, row)
      if (source === null || target === null || !isFolder(source)) continue
      try {
        copyStorage(source, target)
      } catch (error) {
        rmSync(target, { recursive: true, force: true })
        rmSync(codesPath(into, held.principal), { force: true })
        kept.delete(id)
        log(`[private] the storage of ${id} could not be copied, so it does not run in this private window: ${String(error)}`)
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
    const copiedRows: string[] = []
    for (const [id, { principal }] of [...kept]) {
      try {
        copyRows(from, into, principal)
        copiedRows.push(principal)
      } catch (error) {
        dropLedgerRows(into, principal)
        rmSync(codesPath(into, principal), { force: true })
        kept.delete(id)
        log(`[private] the grants of ${id} could not be copied, so it does not run in this private window: ${String(error)}`)
      }
    }
    const handBack = groupsLeftOut(installed, kept)
    const leftOut = accountsLeftOut(installed)
    if (kept.size === 0 && widgets.length === 0 && handBack.length === 0 && leftOut.length === 0) return []
    copiedBundles.push(...copyLeftOutIcons(from, into, leftOut, copy, log))
    const principals = new Set([...kept.values()].map((held) => held.principal))
    const records = stored.filter((grant) => principals.has(grant.principal))
    const copiedKeys = [...kept.values()].some((held) => held.rows.some((row) => row.type === 'account')) ? copyAccountKeys(from, into, copy, log) : undefined
    try {
      mkdirSync(join(into, INTEGRATIONS_DIR), { recursive: true, mode: 0o700 })
      if (records.length > 0) writeFileAtomic(join(into, INTEGRATIONS_DIR, GRANTS_FILE), serializeGrants(records))
      writeFileAtomic(join(into, INTEGRATIONS_DIR, INSTALLED_FILE), serializeInstalled([...[...kept.values()].flatMap((held) => held.rows), ...widgets], handBack, leftOut))
      // What the session follows is the profile these were first copied from: a private session writes none of its own changes to disk, so a window opened from it has nothing newer to follow there.
      if (kept.size > 0) writePrivateSource(into, readPrivateSource(from) ?? from)
    } catch (error) {
      for (const principal of copiedRows) dropLedgerRows(into, principal)
      for (const path of [...copiedCodes, ...copiedBundles, ...(copiedKeys === undefined ? [] : [copiedKeys]), join(into, INTEGRATIONS_DIR, GRANTS_FILE), join(into, INTEGRATIONS_DIR, PRIVATE_SOURCE_FILE)]) rmSync(path, { recursive: true, force: true })
      log(`[private] the integrations could not be listed for this private window, so none runs in it: ${String(error)}`)
      return []
    }
    return [...kept.keys(), ...widgets.map((widget) => widget.id)]
  } catch (error) {
    log(`[private] the integrations could not be copied: ${String(error)}`)
    return []
  }
}
