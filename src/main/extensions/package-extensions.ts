// The browser extensions the packages of this build carry in their own files: unpacked once at build into a folder beside the
// package's `.crx`, listed with the package and the declaration each is under (`bundled-extensions.json`), and added from there. A
// new profile adds each one its default profile lists (`default-extensions.json`), as drawn: no question, since the person chose Orivon,
// not the extension. Each is loaded in place from the folder, recorded in the registry as carried by that package and declaration,
// followed to the folder of the Orivon that runs on every start after, and added again, with the install question, when the person presses
// Add on the package's page. A profile that ran before is never given the list again, so an extension the person removed stays removed
// until they ask.
import { readFileSync } from 'node:fs'
import { access, readFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { defaultExtensions } from '../default-profile/default-profile.js'
import type { DefaultExtension } from '../default-profile/default-profile.js'
import { loadableManifest, readExtensionManifest } from '../../broker/policy/extension-manifest.js'
import { isString, ownProperty } from '../../broker/policy/own-property.js'
import { isPackageName } from '../../integrations/package-name.js'
import { builtinPackageNamed, carriedDeclaration } from '../integrations/builtins/packages.js'
import { generateId } from '../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { bundledRecordFile, readBundledRecord, type BundledRecord } from './bundled-folder.js'
import { installBundled, type InstallContext, type InstallOutcome, type InstallWhere } from './install-runner.js'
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
  /** The SHA-256 of its `.crx`, which the package's declaration pins. */
  readonly sha256: string
  /** The folder it is unpacked into, named after its `.crx` without the suffix. */
  readonly folder: string
  /** That folder's path: the extension is loaded from it, where it is. */
  readonly path: string
}

const DECLARATION_ID = /^[a-z][a-z0-9-]*$/
const SHA256 = /^[0-9a-f]{64}$/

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
    const { file, name, declaration, sha256 } = item
    const carrier = item['package']
    if (typeof file !== 'string' || !/^[\w-][\w.-]*\.crx$/.test(file) || file.includes('..') || typeof name !== 'string') {
      report('a bundled extensions entry has no usable file or name')
      continue
    }
    if (typeof carrier !== 'string' || !isPackageName(carrier) || typeof declaration !== 'string' || !DECLARATION_ID.test(declaration) || typeof sha256 !== 'string' || !SHA256.test(sha256)) {
      report(`a bundled extensions entry for ${name} names no usable package, declaration and digest`)
      continue
    }
    const folder = file.slice(0, -'.crx'.length)
    found.push({ package: carrier, declaration, name, sha256, folder, path: join(dir, 'extensions', folder) })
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

/** What says which declarations a package carries and the file each pins: the build's own, unless a test hands another. */
export type DeclaredBy = (name: string, id: string) => { readonly hash: string } | undefined

/** Whether `extension` is the declaration `listed` names. */
const isListed = (extension: ShippedExtension, listed: DefaultExtension): boolean => extension.package === listed.package && extension.declaration === listed.declaration

/**
 * Adds `extension` from its folder as carried by its package, pinned or not. The unpacked file must be the one the package's declaration pins, as a
 * site's carried file must be the one its declaration does. With `ask` the install question is asked first, in the tab `ask.where` names, naming the
 * package as the carrier. Never throws.
 */
async function addCarried (install: InstallContext, extension: ShippedExtension, pinned: boolean, declaredBy: DeclaredBy, ask?: { readonly where?: InstallWhere }): Promise<InstallOutcome> {
  const record = readBundledRecord(dirname(extension.path), extension.folder)
  if (record === undefined) return { installed: false, reason: `${bundledRecordFile(extension.folder)} is missing (node scripts/build/fetch-bundled-extensions.mjs unpacks it)` }
  const declared = declaredBy(extension.package, extension.declaration)
  if (declared === undefined) return { installed: false, reason: `no package of this build carries ${extension.declaration} under ${extension.package}` }
  if (record.sha256 !== declared.hash) return { installed: false, reason: `${extension.name} is not the file ${extension.package} pins` }
  const held = ask === undefined ? undefined : readRegistry(install.userDataPath).find((entry) => entry.id === idOfRecord(record))
  if (held !== undefined) return { installed: false, reason: `install refused: ${held.name} is installed already. Remove it before adding the copy ${extension.package} carries.` }
  try {
    return await installBundled(install, { folder: extension.folder, path: extension.path, record, carriedBy: { package: extension.package, declaration: extension.declaration, hash: record.sha256 } },
      { pinned, ...(ask === undefined ? {} : { ask: { carrier: builtinPackageNamed(extension.package)?.title ?? extension.package, ...(ask.where === undefined ? {} : { where: ask.where }) } }) })
  } catch (error) {
    return { installed: false, reason: String(error) }
  }
}

/**
 * Adds each extension the default profile lists (`default-extensions.json` in `dir`) that the packages of this build carry, as the
 * default profile gives it. One that fails to install is logged and the rest still go in: the browser starts either way.
 */
export async function addDefaultExtensions (install: InstallContext, dir: string, declaredBy: DeclaredBy = carriedDeclaration): Promise<void> {
  const carried = await shippedExtensions(dir, logger)
  for (const listed of await defaultExtensions(dir, logger)) {
    const extension = carried.find((each) => isListed(each, listed))
    if (extension === undefined) {
      logger(`${listed.declaration} of ${listed.package} was not installed: no package of this build carries it`)
      continue
    }
    const outcome = await addCarried(install, extension, listed.pinned, declaredBy)
    if (!outcome.installed) logger(`${extension.name} was not installed: ${outcome.reason}`)
  }
}

/** The id an extension unpacked with its record gets: the one its developer key gives. Undefined when the record carries no usable key. */
function idOfRecord (record: BundledRecord): string | undefined {
  const key = ownProperty(record.manifest, 'key', isString)
  const canonical = key === undefined ? undefined : canonicalizeManifestKey(key)
  return canonical === undefined ? undefined : generateId(canonical)
}

/** An extension a package of this build carries, as the package's page offers it. */
export interface CarriedOffer {
  /** The declaration's id under the package, which Add is asked with. */
  readonly id: string
  readonly name: string
  /** Whether the browser holds the copy this declaration installed. */
  readonly added: boolean
}

/** The extensions the package `name` of this build carries that this build has the files of, each with whether the browser holds its copy. Never throws. */
export async function carriedOffers (userDataPath: string, dir: string, name: string, declaredBy: DeclaredBy = carriedDeclaration): Promise<readonly CarriedOffer[]> {
  const held = readRegistry(userDataPath)
  const offers: CarriedOffer[] = []
  for (const extension of await shippedExtensions(dir, () => {})) {
    if (extension.package !== name || declaredBy(name, extension.declaration) === undefined) continue
    offers.push({ id: extension.declaration, name: extension.name, added: held.some((entry) => entry.source.kind === 'bundled' && entry.source.package === name && entry.source.declaration === extension.declaration) })
  }
  return offers
}

/**
 * Adds the extension the package `name` carries under the declaration `id`, from the folder a new profile gets, after the install question
 * asked in the tab `where` names: the person pressed Add, so they decide. It is pinned as the default profile pins it. Never throws.
 */
export async function addPackageExtension (install: InstallContext, dir: string, name: string, id: string, where?: InstallWhere, declaredBy: DeclaredBy = carriedDeclaration): Promise<InstallOutcome> {
  const list = await defaultExtensions(dir, logger)
  const extension = (await shippedExtensions(dir, logger)).find((each) => each.package === name && each.declaration === id)
  if (extension === undefined) return { installed: false, reason: `the build does not ship ${id} for ${name}` }
  return await addCarried(install, extension, list.some((listed) => isListed(extension, listed) && listed.pinned), declaredBy, { ...(where === undefined ? {} : { where }) })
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

/** `entry`, recorded as carried by the package, declaration and file `item` names: the entry itself when it is recorded so already. A profile that kept the extension from before the package was recorded is re-recorded here, on and pinned as it was: only its source says more. */
function recordedAs (entry: InstalledExtension, item: ShippedExtension): InstalledExtension {
  if (entry.source.kind !== 'bundled' || (entry.source.package === item.package && entry.source.declaration === item.declaration && entry.source.hash === item.sha256)) return entry
  return { ...entry, source: { kind: 'bundled', folder: entry.source.folder, package: item.package, declaration: item.declaration, hash: item.sha256 } }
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
