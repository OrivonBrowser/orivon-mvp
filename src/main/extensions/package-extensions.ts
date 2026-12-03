// The browser extensions the packages of this build carry in their own files: unpacked once at build into a folder beside the
// package's `.crx`, listed with the package and the declaration each is under (`bundled-extensions.json`), and added from there. A
// new profile adds each one its default profile lists (`default-extensions.json`), as drawn: no question, since the person chose Orivon,
// not the extension. Each is loaded in place from the folder, recorded in the registry as carried by that package and declaration,
// followed to the folder of the Orivon that runs on every start after, and put back when the person asks for it. A profile that ran
// before is never given the list again, so an extension the person removed stays removed until they ask.
import { readFileSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { defaultExtensions } from '../default-profile/default-profile.js'
import type { DefaultExtension } from '../default-profile/default-profile.js'
import { loadableManifest, readExtensionManifest } from '../../broker/policy/extension-manifest.js'
import { isString, ownProperty } from '../../broker/policy/own-property.js'
import { isPackageName } from '../../integrations/package-name.js'
import { generateId } from '../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { bundledRecordFile, readBundledRecord, type BundledRecord } from './bundled-folder.js'
import { installBundled, type InstallContext, type InstallOutcome } from './install-runner.js'
import { canonicalizeManifestKey, readRegistry, writeRegistry } from './registry-runner.js'
import { registerPendingInstalled } from './runtime-installed.js'
import type { InstalledExtension } from './registry.js'

const logger = (problem: string): void => { console.error(`[extensions] bundled: ${problem}`) }

/** An extension a package of this build carries, with the folder it is unpacked into. */
export interface ShippedExtension {
  /** The name of the package that carries it. */
  readonly package: string
  /** The declaration it is under in that package. */
  readonly declaration: string
  readonly name: string
  /** The folder it is unpacked into, named after its `.crx` without the suffix. */
  readonly folder: string
  /** That folder's path: the extension is loaded from it, where it is. */
  readonly path: string
}

const DECLARATION_ID = /^[a-z][a-z0-9-]*$/

/** The listed extensions that name a usable file, package and declaration, with the folder each is unpacked into. The list itself is read by the caller. */
export function parseShippedExtensions (text: string, dir: string, report: (problem: string) => void): ShippedExtension[] {
  let listed: unknown
  try {
    listed = JSON.parse(text)
  } catch (error) {
    report(`the bundled extensions list cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
  if (!Array.isArray(listed)) {
    report('the bundled extensions list is not an array')
    return []
  }
  const found: ShippedExtension[] = []
  for (const entry of listed as unknown[]) {
    const item = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>
    const { file, name, declaration } = item
    const carrier = item['package']
    if (typeof file !== 'string' || !/^[\w-][\w.-]*\.crx$/.test(file) || file.includes('..') || typeof name !== 'string') {
      report('a bundled extensions entry has no usable file or name')
      continue
    }
    if (typeof carrier !== 'string' || !isPackageName(carrier) || typeof declaration !== 'string' || !DECLARATION_ID.test(declaration)) {
      report(`a bundled extensions entry for ${name} names no usable package and declaration`)
      continue
    }
    const folder = file.slice(0, -'.crx'.length)
    found.push({ package: carrier, declaration, name, folder, path: join(dir, 'extensions', folder) })
  }
  return found
}

/** The extensions the packages carry, from `bundled-extensions.json`. An entry whose unpacked folder is not there (the fetch did not run, or failed) is passed to `report` and left out; so is a list that cannot be read. Never throws. */
export async function shippedExtensions (dir: string, report: (problem: string) => void): Promise<ShippedExtension[]> {
  let text: string
  try {
    text = await readFile(join(dir, 'bundled-extensions.json'), 'utf8')
  } catch (error) {
    report(`the bundled extensions list cannot be read: ${error instanceof Error ? error.message : String(error)}`)
    return []
  }
  const found: ShippedExtension[] = []
  for (const extension of parseShippedExtensions(text, dir, report)) {
    try {
      await access(join(extension.path, 'manifest.json'))
      found.push(extension)
    } catch {
      report(`${extension.name} is not installed: ${extension.path} is missing (node scripts/build/fetch-bundled-extensions.mjs fetches and unpacks it)`)
    }
  }
  return found
}

/** Whether `extension` is the declaration `listed` names. */
const isListed = (extension: ShippedExtension, listed: DefaultExtension): boolean => extension.package === listed.package && extension.declaration === listed.declaration

/** Adds `extension` from its folder as carried by its package, pinned or not. Never throws. */
async function addCarried (install: InstallContext, extension: ShippedExtension, pinned: boolean): Promise<InstallOutcome> {
  const record = readBundledRecord(dirname(extension.path), extension.folder)
  if (record === undefined) return { installed: false, reason: `${bundledRecordFile(extension.folder)} is missing (node scripts/build/fetch-bundled-extensions.mjs unpacks it)` }
  try {
    return await installBundled(install, { folder: extension.folder, path: extension.path, record, carriedBy: { package: extension.package, declaration: extension.declaration } }, { pinned })
  } catch (error) {
    return { installed: false, reason: String(error) }
  }
}

/**
 * Adds each extension the default profile lists (`default-extensions.json` in `dir`) that the packages of this build carry, as the
 * default profile gives it. One that fails to install is logged and the rest still go in: the browser starts either way.
 */
export async function addDefaultExtensions (install: InstallContext, dir: string): Promise<void> {
  const carried = await shippedExtensions(dir, logger)
  for (const listed of await defaultExtensions(dir, logger)) {
    const extension = carried.find((each) => isListed(each, listed))
    if (extension === undefined) {
      logger(`${listed.declaration} of ${listed.package} was not installed: no package of this build carries it`)
      continue
    }
    const outcome = await addCarried(install, extension, listed.pinned)
    if (!outcome.installed) logger(`${extension.name} was not installed: ${outcome.reason}`)
  }
}

/** The id an extension unpacked with its record gets: the one its developer key gives. Undefined when the record carries no usable key. */
function idOfRecord (record: BundledRecord): string | undefined {
  const key = ownProperty(record.manifest, 'key', isString)
  const canonical = key === undefined ? undefined : canonicalizeManifestKey(key)
  return canonical === undefined ? undefined : generateId(canonical)
}

/**
 * Installs the extension a package of this build carries with the id `extensionId` from the same folder a new profile gets, with
 * no question: the person pressed to have it back, so there is nobody else to ask. It is pinned as the default profile pins it.
 * Never throws.
 */
export async function restoreBundledExtension (install: InstallContext, dir: string, extensionId: string): Promise<InstallOutcome> {
  const list = await defaultExtensions(dir, logger)
  for (const extension of await shippedExtensions(dir, logger)) {
    const record = readBundledRecord(dirname(extension.path), extension.folder)
    if (record === undefined || idOfRecord(record) !== extensionId) continue
    return await addCarried(install, extension, list.some((listed) => isListed(extension, listed) && listed.pinned))
  }
  return { installed: false, reason: 'the build does not ship that extension' }
}

/** The part of the extensions subsystem `turnOnBundledExtension` works through. */
export interface BundledExtensionControl {
  readonly list: () => readonly { readonly id: string }[]
  readonly setEnabled: (id: string, enabled: boolean) => Promise<void>
  readonly restoreBundled: (id: string) => Promise<InstallOutcome>
}

const turningOn = new Map<string, Promise<boolean>>()

/** Turns on a shipped extension: loads it when it is installed and off, installs it again when the person removed it. Answers whether it is on. A second call for the same extension joins the first. */
export function turnOnBundledExtension (control: BundledExtensionControl, extensionId: string): Promise<boolean> {
  const running = turningOn.get(extensionId)
  if (running !== undefined) return running
  const started = turnOn(control, extensionId).finally(() => { turningOn.delete(extensionId) })
  turningOn.set(extensionId, started)
  return started
}

async function turnOn (control: BundledExtensionControl, extensionId: string): Promise<boolean> {
  if (control.list().some((extension) => extension.id === extensionId)) {
    await control.setEnabled(extensionId, true)
    return true
  }
  const outcome = await control.restoreBundled(extensionId)
  if (!outcome.installed) console.error(`[extensions] bundled: ${extensionId} was not installed again: ${outcome.reason}`)
  return outcome.installed
}

/** `entry`, made to describe the folder its extension is loaded from now: undefined when the folder's record is not that extension's. */
function following (entry: InstalledExtension, path: string, record: BundledRecord): InstalledExtension | undefined {
  const parsed = readExtensionManifest(record.manifest)
  const key = ownProperty(record.manifest, 'key', isString)
  const canonical = key === undefined ? undefined : canonicalizeManifestKey(key)
  if (!parsed.ok || canonical === undefined || generateId(canonical) !== entry.id) return undefined
  const { name, version } = parsed.facts
  if (entry.path === path && entry.version === version && entry.name === name) return entry
  if (entry.enabled && entry.version !== version) registerPendingInstalled(entry.id, { reason: 'update', previousVersion: entry.version })
  return { ...entry, path, name, version, updatedAt: entry.version === version ? entry.updatedAt : Date.now(), stripped: loadableManifest(record.manifest).stripped }
}

/** `entry`, recorded as carried by the package and declaration `item` names: the entry itself when it is recorded so already. A profile that kept the extension from before the package was recorded is re-recorded here, on and pinned as it was: only its source says more. */
function recordedAs (entry: InstalledExtension, item: ShippedExtension): InstalledExtension {
  if (entry.source.kind !== 'bundled' || (entry.source.package === item.package && entry.source.declaration === item.declaration)) return entry
  return { ...entry, source: { kind: 'bundled', folder: entry.source.folder, package: item.package, declaration: item.declaration } }
}

/**
 * Runs before the extensions load, on every start. An extension of the registry that came with Orivon (`source.kind ===
 * 'bundled'`) is loaded from a folder of the application, so its entry takes that folder's place (a package that is
 * mounted somewhere new at each start, the AppImage, moves it) and its version (an Orivon that brings a newer one brings
 * it here), and says which package and declaration carry it. An extension the person installed over it, removed or switched
 * off is left as it is: only an entry that still says it is bundled follows, and one that is not in the registry is never
 * added. Synchronous and small: the registry, the list and one record per bundled extension. Never throws.
 */
export function refreshBundledExtensions (userDataPath: string, dir: string): void {
  try {
    const registry = readRegistry(userDataPath)
    if (!registry.some((entry) => entry.source.kind === 'bundled')) return
    const listed = parseShippedExtensions(readFileSync(join(dir, 'bundled-extensions.json'), 'utf8'), dir, logger)
    let changed = false
    const next = registry.map((entry) => {
      if (entry.source.kind !== 'bundled') return entry
      const { folder } = entry.source
      const item = listed.find((candidate) => candidate.folder === folder)
      const record = item === undefined ? undefined : readBundledRecord(dirname(item.path), folder)
      if (item === undefined || record === undefined) return entry
      const followed = following(entry, item.path, record)
      if (followed === undefined) {
        logger(`${entry.name} is not the extension in ${item.path}: it keeps the folder it has`)
        return entry
      }
      const refreshed = recordedAs(followed, item)
      if (refreshed !== entry) changed = true
      return refreshed
    })
    if (changed) writeRegistry(userDataPath, next)
  } catch (error) {
    logger(`the bundled extensions could not be brought up to date: ${String(error)}`)
  }
}
