// Orivon's own record of installed extensions -- pure: parse, serialise and
// describe, no `electron`, no filesystem (registry-runner.ts is the I/O
// half, src/main/README.md's suffix rule). Electron itself remembers
// nothing about a loaded extension across restarts, so this file's shape is
// what extensions-subsystem.ts replays at every boot (./README.md's Design
// notes).

import { isArray, isFiniteNumber, isString, ownProperty } from '../../broker/policy/own-property.js'
import type { StrippedRecord } from '../../broker/policy/extension-manifest.js'
import { publisherOf } from '../../integrations/publisher.js'
import type { Publisher } from '../../integrations/publisher.js'

/** The package of the build that carries an extension unpacked with Orivon, the declaration it is under there and the SHA-256 of the `.crx` it was unpacked from. */
export interface BundledCarrier {
  readonly package: string
  readonly declaration: string
  readonly hash: string
}

export type ExtensionSource =
  | { readonly kind: 'unpacked', readonly from: string }
  | { readonly kind: 'file', readonly fileName: string }
  | { readonly kind: 'store', readonly storeId: string }
  /** A `.crx` a Web3site carries: `hash` is the SHA-256 its declaration pins, which the file was checked against. */
  | { readonly kind: 'site', readonly origin: string, readonly declarationId: string, readonly crxPath: string, readonly hash: string }
  /**
   * Shipped unpacked with Orivon and loaded from there: `folder` names it under the default profile's `extensions/`. `package`, `declaration` and `hash` name
   * the built-in package that carries it, the declaration it is under there and the SHA-256 of the `.crx` it was unpacked from: the three a site-carried
   * copy's source says of its site, so the row it has is filed under the package. An entry written before the package was recorded has none of them until
   * the start that records it (`./package-extensions.ts`).
   */
  | ({ readonly kind: 'bundled', readonly folder: string } & Partial<BundledCarrier>)

/**
 * Who updates this extension, tracked separately from `source` (a `file`
 * install and an `unpacked` one are both `{ kind: 'none' }`, for different
 * reasons `reason` names) -- the Extensions view of `orivon://settings/integrations` always shows who updates
 * each extension, so this can never be left implicit in `source`.
 */
export type ExtensionUpdater =
  | { readonly kind: 'none', readonly reason: string }
  | {
    readonly kind: 'store'
    readonly lastCheckedAt?: number
    readonly lastResult?: string
    /** Set when the last check found an update whose facts widen on what is
     * installed (T19's subset rule): the exact bytes the "Update" button
     * re-fetches, without another Omaha check, once the person reviews and
     * approves it (install-store-runner.ts's `updateFromStore`). A successful
     * install into this slot replaces the whole registry entry, including
     * this field; a later check that finds no update does not clear it on
     * its own (install-store-runner.ts's own doc on `updateFromStore`). */
    readonly pendingUpdate?: { readonly url: string, readonly version: string }
  }
  /** The site that carries it updates it: a new file arrives when the site declares one with a new hash. */
  | {
    readonly kind: 'site'
    readonly lastCheckedAt?: number
    readonly lastResult?: string
    /** The hash of a version the person declined, which is not asked about again; a different hash is. */
    readonly declinedHash?: string
    /** The hash of a file that was refused (wrong bytes, an older version, another extension), which is not fetched again; a different hash is. */
    readonly refusedHash?: string
    /** Who published the site when the extension was added: new versions are taken only while the site has the same publisher. */
    readonly publisher?: Publisher
  }

/** What a Web3 Score provider judged of the copy of an extension a site carried, as the install question showed it: the level and who judged. */
export interface ExtensionJudgement {
  readonly level: 1 | 2 | 3 | 4
  readonly by: string
}

export interface InstalledExtension {
  readonly id: string
  readonly name: string
  readonly version: string
  readonly enabled: boolean
  readonly installedAt: number
  readonly updatedAt: number
  readonly source: ExtensionSource
  readonly updater: ExtensionUpdater
  /** Absolute path to the loaded folder: `<userData>/extensions/<slot>/<version>/`. */
  readonly path: string
  /** What `loadableManifest` removed from this extension's manifest, kept so
   * those APIs could be served from Orivon's own engine later, and so the
   * extensions page can say what Orivon does not yet run. */
  readonly stripped: StrippedRecord
  /** The judgement the site's Web3 Score provider gave this copy when it was installed or last updated (shown in the install question when one was asked); replaced or dropped by the next install or update. Absent for a store, file or folder install, or a copy no provider judged. */
  readonly judgement?: ExtensionJudgement
}

/**
 * The sentence the extensions page shows for `entry`. Chrome Web Store
 * wording comes first regardless of `source`, since `updater.kind` is the
 * fact that actually decides what happens next; `source.kind` only
 * distinguishes the two `'none'` sentences from each other.
 */
export function describeUpdater (entry: InstalledExtension): string {
  if (entry.updater.kind === 'store') {
    const parts = [
      'Updated by the Chrome Web Store (Google), checked at start and every 5 hours. ' +
      'Each update is checked against Google\'s and the developer\'s signatures before it runs.'
    ]
    if (entry.updater.lastCheckedAt !== undefined) {
      parts.push(`Last checked ${new Date(entry.updater.lastCheckedAt).toISOString()}.`)
    }
    if (entry.updater.lastResult !== undefined) {
      parts.push(entry.updater.lastResult.endsWith('.') ? entry.updater.lastResult : `${entry.updater.lastResult}.`)
    }
    return parts.join(' ')
  }
  if (entry.updater.kind === 'site') {
    const parts = [
      `Updated with ${entry.source.kind === 'site' ? entry.source.origin : 'the site that carries it'}. ` +
      'A new version is taken only when the site declares its file with a new hash, and is checked against that hash and the developer\'s signature; ' +
      'one that asks for more access asks again.'
    ]
    if (entry.updater.lastCheckedAt !== undefined) {
      parts.push(`Last checked ${new Date(entry.updater.lastCheckedAt).toISOString()}.`)
    }
    if (entry.updater.lastResult !== undefined) {
      parts.push(entry.updater.lastResult.endsWith('.') ? entry.updater.lastResult : `${entry.updater.lastResult}.`)
    }
    return parts.join(' ')
  }
  if (entry.source.kind === 'unpacked') {
    return `No automatic updates. Reload it from ${entry.source.from} to pick up changes.`
  }
  if (entry.source.kind === 'bundled') {
    return 'Comes with Orivon and is updated with it.'
  }
  if (entry.source.kind === 'file' && entry.source.fileName.toLowerCase().endsWith('.zip')) {
    return 'No automatic updates. A newer .zip with the same key updates it in place; ' +
      'a .zip with no key, or a different key, installs as a separate extension.'
  }
  return 'No automatic updates. Install a newer file to update it.'
}

// --- serialisation, strict on the way back in ---

/** A bundled extension's folder name as the default profile's list gives it: one plain path segment. The entry's `path` is what loads. */
export const BUNDLED_FOLDER = /^[\w-][\w.-]*$/

function parseSource (raw: unknown): ExtensionSource | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const kind = ownProperty(raw, 'kind', isString)
  if (kind === 'unpacked') {
    const from = ownProperty(raw, 'from', isString)
    return from === undefined ? undefined : { kind, from }
  }
  if (kind === 'file') {
    const fileName = ownProperty(raw, 'fileName', isString)
    return fileName === undefined ? undefined : { kind, fileName }
  }
  if (kind === 'store') {
    const storeId = ownProperty(raw, 'storeId', isString)
    return storeId === undefined ? undefined : { kind, storeId }
  }
  if (kind === 'site') {
    const origin = ownProperty(raw, 'origin', isString)
    const declarationId = ownProperty(raw, 'declarationId', isString)
    const crxPath = ownProperty(raw, 'crxPath', isString)
    const hash = ownProperty(raw, 'hash', isString)
    return origin === undefined || declarationId === undefined || crxPath === undefined || hash === undefined ? undefined : { kind, origin, declarationId, crxPath, hash }
  }
  if (kind === 'bundled') {
    const folder = ownProperty(raw, 'folder', isString)
    if (folder === undefined || !BUNDLED_FOLDER.test(folder)) return undefined
    const carrier = ownProperty(raw, 'package', isString)
    const declaration = ownProperty(raw, 'declaration', isString)
    const hash = ownProperty(raw, 'hash', isString)
    return { kind, folder, ...(carrier === undefined || declaration === undefined || hash === undefined ? {} : { package: carrier, declaration, hash }) }
  }
  return undefined
}

function parseUpdater (raw: unknown): ExtensionUpdater | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const kind = ownProperty(raw, 'kind', isString)
  if (kind === 'none') {
    const reason = ownProperty(raw, 'reason', isString)
    return reason === undefined ? undefined : { kind, reason }
  }
  if (kind === 'store') {
    const lastCheckedAt = ownProperty(raw, 'lastCheckedAt', isFiniteNumber)
    const lastResult = ownProperty(raw, 'lastResult', isString)
    const pendingUpdate = parsePendingUpdate(ownProperty(raw, 'pendingUpdate', (v): v is object => typeof v === 'object' && v !== null))
    return {
      kind,
      ...(lastCheckedAt === undefined ? {} : { lastCheckedAt }),
      ...(lastResult === undefined ? {} : { lastResult }),
      ...(pendingUpdate === undefined ? {} : { pendingUpdate })
    }
  }
  if (kind === 'site') {
    const lastCheckedAt = ownProperty(raw, 'lastCheckedAt', isFiniteNumber)
    const lastResult = ownProperty(raw, 'lastResult', isString)
    const declinedHash = ownProperty(raw, 'declinedHash', isString)
    const refusedHash = ownProperty(raw, 'refusedHash', isString)
    const stored = ownProperty(raw, 'publisher', (value): value is Publisher => publisherOf(value) !== undefined)
    const publisher = stored === undefined ? undefined : publisherOf(stored)
    return {
      kind,
      ...(lastCheckedAt === undefined ? {} : { lastCheckedAt }),
      ...(lastResult === undefined ? {} : { lastResult }),
      ...(declinedHash === undefined ? {} : { declinedHash }),
      ...(refusedHash === undefined ? {} : { refusedHash }),
      ...(publisher === undefined ? {} : { publisher })
    }
  }
  return undefined
}

function parsePendingUpdate (raw: unknown): { readonly url: string, readonly version: string } | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const url = ownProperty(raw, 'url', isString)
  const version = ownProperty(raw, 'version', isString)
  return url === undefined || version === undefined ? undefined : { url, version }
}

const isLevel = (value: unknown): value is ExtensionJudgement['level'] => value === 1 || value === 2 || value === 3 || value === 4

/** A level from 1 to 4 and the provider's name; anything else is read as no judgement, so a card never shows a level nobody gave. */
function parseJudgement (raw: unknown): ExtensionJudgement | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const level = ownProperty(raw, 'level', isLevel)
  const by = ownProperty(raw, 'by', isString)
  return level === undefined || by === undefined || by === '' ? undefined : { level, by }
}

function parseStripped (raw: unknown): StrippedRecord | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const permissions = ownProperty(raw, 'permissions', isArray)
  const optionalPermissions = ownProperty(raw, 'optionalPermissions', isArray)
  if (permissions === undefined || !permissions.every(isString)) return undefined
  if (optionalPermissions === undefined || !optionalPermissions.every(isString)) return undefined
  // declarativeNetRequest is deliberately typed `unknown` (StrippedRecord's
  // own doc): it is whatever JSON value the stripped manifest's
  // declarative_net_request key held, or absent -- nothing here can, or
  // should, validate its shape.
  return {
    permissions: permissions as string[],
    optionalPermissions: optionalPermissions as string[],
    declarativeNetRequest: Object.hasOwn(raw, 'declarativeNetRequest') ? (raw as { declarativeNetRequest: unknown }).declarativeNetRequest : undefined
  }
}

function parseInstalledExtension (raw: unknown): InstalledExtension | undefined {
  if (typeof raw !== 'object' || raw === null) return undefined
  const id = ownProperty(raw, 'id', isString)
  const name = ownProperty(raw, 'name', isString)
  const version = ownProperty(raw, 'version', isString)
  const enabled = ownProperty(raw, 'enabled', (v): v is boolean => typeof v === 'boolean')
  const installedAt = ownProperty(raw, 'installedAt', isFiniteNumber)
  const updatedAt = ownProperty(raw, 'updatedAt', isFiniteNumber)
  const path = ownProperty(raw, 'path', isString)
  const source = parseSource(ownProperty(raw, 'source', (v): v is object => typeof v === 'object' && v !== null))
  const updater = parseUpdater(ownProperty(raw, 'updater', (v): v is object => typeof v === 'object' && v !== null))
  const stripped = parseStripped(ownProperty(raw, 'stripped', (v): v is object => typeof v === 'object' && v !== null))
  const judgement = parseJudgement(ownProperty(raw, 'judgement', (v): v is object => typeof v === 'object' && v !== null))
  if (id === undefined || name === undefined || version === undefined || enabled === undefined ||
    installedAt === undefined || updatedAt === undefined || path === undefined ||
    source === undefined || updater === undefined || stripped === undefined) {
    return undefined
  }
  return { id, name, version, enabled, installedAt, updatedAt, source, updater, path, stripped, ...(judgement === undefined ? {} : { judgement }) }
}

export interface ParsedRegistry {
  readonly entries: readonly InstalledExtension[]
  /** True when the text was not this file's own well-formed shape at all --
   * registry-runner.ts logs a warning and treats this the same as "nothing
   * installed yet", never a crash (README.md's Design notes). */
  readonly corrupt: boolean
}

const EMPTY_CORRUPT: ParsedRegistry = { entries: [], corrupt: true }

/**
 * Strict: the whole file is trusted only if every entry in it validates.
 * One malformed entry could as easily be a half-written crash as a bug, and
 * silently keeping the entries that DID parse would load a registry the
 * next write might not reproduce -- failing the whole read closed, the same
 * direction `src/broker/grants/node-ledger-storage.ts`'s version-floor
 * sentinel takes, is what keeps a corrupt file from behaving differently
 * from run to run.
 */
export function parseRegistry (raw: string): ParsedRegistry {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return EMPTY_CORRUPT
  }
  if (typeof parsed !== 'object' || parsed === null) return EMPTY_CORRUPT
  const extensionsRaw = ownProperty(parsed, 'extensions', isArray)
  if (extensionsRaw === undefined) return EMPTY_CORRUPT
  const entries: InstalledExtension[] = []
  for (const item of extensionsRaw) {
    const entry = parseInstalledExtension(item)
    if (entry === undefined) return EMPTY_CORRUPT
    entries.push(entry)
  }
  return { entries, corrupt: false }
}

export function serializeRegistry (entries: readonly InstalledExtension[]): string {
  return JSON.stringify({ extensions: entries })
}
