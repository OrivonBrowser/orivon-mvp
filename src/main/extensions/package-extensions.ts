// The browser extensions an Orivon of an earlier release carried unpacked in its own files: unpacked once at build into a folder beside the `.crx`, listed
// (`bundled-extensions.json`) with the package and declaration each is under, and loaded in place from that folder. A profile that holds one keeps it loaded from the folder of
// the Orivon that runs, which this file follows at every start; the first start of a release that pre-installs the package's site takes the copy over as the site's own, with the same
// id, choices and data (`./install-site-runner.ts`), after which nothing reads the folder. Nothing here adds an extension.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { loadableManifest, readExtensionManifest } from '../../broker/policy/extension-manifest.js'
import { isString, ownProperty } from '../../broker/policy/own-property.js'
import { isPackageName } from '../../integrations/package-name.js'
import { generateId } from '../../../vendor/electron-chrome-web-store/src/browser/id.js'
import { readBundledRecord, type BundledRecord } from './bundled-folder.js'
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
  /** For a content blocker: the `webRequest` event whose listener it registers once it filters. Pages wait for it. */
  readonly readyWhenListening?: string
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
    const { file, name, declaration, sha256, readyWhenListening } = item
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
    found.push({ package: carrier, declaration, name, sha256, folder, path: join(dir, 'extensions', folder), ...(typeof readyWhenListening === 'string' ? { readyWhenListening } : {}) })
  }
  return found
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
