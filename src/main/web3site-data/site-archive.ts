// The archive a Web3site's data leaves in: its name, its manifest and the rules for the names of its entries. Pure; the
// bytes are written by site-archive-runner.ts. The format is specified in docs/architecture/site-export-format.md.
import type { CapabilityKind } from '../../contracts/manifest.js'
import type { CodeGrant } from '../../broker/grants/code-grant-storage.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { MAX_PAGES_PER_STORE, MAX_STORES, isStorageOrigin, isStoragePath } from '../site-storage/site-storage-format.js'
import type { StorageInventory } from '../site-storage/site-storage-format.js'

/** The major version is part of the name: a reader refuses any other `orivon-site-export/<n>`. */
export const SITE_EXPORT_FORMAT = 'orivon-site-export/1'

export const MANIFEST_PATH = 'orivon-export.json'
export const FILES_PREFIX = 'files/'

/** What an archive may hold over all its entries, before compression. The cap of an unpacked extension is the same. */
export const MAX_EXPORT_BYTES = 1024 * 1024 * 1024

/** The room kept for the manifest when the rest of the archive is counted against the cap. */
export const MANIFEST_RESERVE_BYTES = 1024 * 1024

/** The most files an archive lists. */
export const MAX_EXPORT_FILES = 100_000

/** The most entries an archive Export makes: the files, the manifest, the three fixed storage documents and every page of every store. */
export const MAX_EXPORT_ENTRIES = MAX_EXPORT_FILES + 1 + 3 + MAX_STORES * MAX_PAGES_PER_STORE

/** The most codes an archive lists grants of, and the most groups it lists for one: a module defines at most 16 groups. */
export const MAX_ARCHIVED_CODES = 64
export const MAX_GROUPS_PER_ARCHIVED_CODE = 16

const MAX_ENTRY_NAME_BYTES = 1024
const MAX_SITE_NAME_CHARS = 200

/** Why a site's browser storage is not in an archive. */
export type StorageLeftOut = 'open' | 'background' | 'too-large' | 'shared-storage'

/** The groups of one standard code that the site itself was given and keeps (`orivon.use`). */
export interface ArchivedCodeGrant {
  readonly code: string
  readonly groups: readonly string[]
}

export interface PermissionsPart {
  readonly capabilities: ReadonlyArray<{ readonly capability: CapabilityKind, readonly patterns: readonly string[] }>
  /** Capabilities the person declined at install, which stay declined. */
  readonly declined: readonly CapabilityKind[]
  /** The kinds of link the site was chosen to open. */
  readonly linkSchemes: readonly string[]
  /** Present only when the site holds remembered code grants of its own; never an integration's, never an Only this time grant. */
  readonly codeGrants?: readonly ArchivedCodeGrant[]
}

/** The reference to the copy Orivon keeps for offline use: where it came from, never its code. */
export interface KeptOfflineReference {
  readonly version: string
  /** `cid:<cid>` for a site fetched through a name; null for a site kept from a plain address. */
  readonly root: string | null
  readonly bundleHash: string
  readonly pinnedAt: number
}

export interface SiteExportManifest {
  readonly format: typeof SITE_EXPORT_FORMAT
  readonly origin: string
  readonly name: string
  readonly exportedAt: string
  readonly orivonVersion: string
  /** `skipped` is present only when a file's name could not be written to an archive and the file was left out. */
  readonly files: { readonly count: number, readonly bytes: number, readonly skipped?: number }
  /** A writer says `leftOut` with one of `StorageLeftOut`; a reader keeps whatever word it finds. */
  readonly storage: StorageInventory | { readonly leftOut: string }
  readonly permissions: PermissionsPart
  readonly keptOffline: KeptOfflineReference | null
}

export type EntryKind = 'manifest' | 'files' | 'storage' | 'unknown'

export type NameCheck = { readonly ok: true } | { readonly ok: false, readonly reason: string }

/**
 * Whether `name` is a path an archive entry may have, whichever folder it is under: relative, forward slashes, no empty,
 * `.` or `..` segment, no drive letter, no backslash, no control character, and short. A reader applies the same check to
 * a folder it does not know before skipping what is in it.
 */
export function checkEntryName (name: string): NameCheck {
  if (name.length === 0) return { ok: false, reason: 'empty entry name' }
  if (Buffer.byteLength(name) > MAX_ENTRY_NAME_BYTES) return { ok: false, reason: 'entry name is too long' }
  if (name.startsWith('/') || /^[a-zA-Z]:/.test(name)) return { ok: false, reason: 'absolute path' }
  // eslint-disable-next-line no-control-regex
  if (/[\\\u0000-\u001f\u007f]/.test(name)) return { ok: false, reason: 'backslash or control character' }
  if (name.split('/').some((segment) => segment === '' || segment === '.' || segment === '..')) return { ok: false, reason: 'empty, "." or ".." path segment' }
  return { ok: true }
}

/** Which part of an archive an entry belongs to, by its first folder. */
export function entryKind (name: string): EntryKind {
  if (name === MANIFEST_PATH) return 'manifest'
  if (name.startsWith(FILES_PREFIX)) return 'files'
  if (name.startsWith('storage/')) return 'storage'
  return 'unknown'
}

/** What a writer may put in an archive: the manifest, a file under `files/`, or one of the paths of a storage copy. */
export function checkWrittenEntry (name: string): NameCheck {
  const shape = checkEntryName(name)
  if (!shape.ok) return shape
  const kind = entryKind(name)
  if (kind === 'manifest' || (kind === 'files' && name.length > FILES_PREFIX.length)) return { ok: true }
  if (kind === 'storage' && isStoragePath(name)) return { ok: true }
  return { ok: false, reason: 'not a place an export writes' }
}

/** The entry name of a file whose path inside the site's files folder is `relative` (forward slashes). */
export const fileEntryName = (relative: string): string => `${FILES_PREFIX}${relative}`

/** Counts what an archive holds against its cap. */
export function createBudget (limit: number): { readonly spend: (bytes: number) => boolean, readonly spent: () => number, readonly left: () => number } {
  let spent = 0
  return {
    spend: (bytes) => {
      if (spent + bytes > limit) return false
      spent += bytes
      return true
    },
    spent: () => spent,
    left: () => limit - spent
  }
}

/**
 * The code grants an archive carries, from the rows the broker lists for a site: the remembered groups of a site principal,
 * one entry per code, codes and groups sorted. An integration's rows, an internal caller's and the ones that last for a visit are
 * left out, and so is whatever a reader would refuse for being past its bounds.
 */
export function codeGrantsOf (rows: ReadonlyArray<Pick<CodeGrant, 'principal' | 'code' | 'group' | 'duration'>>): readonly ArchivedCodeGrant[] {
  const byCode = new Map<string, Set<string>>()
  for (const row of rows) {
    if (row.duration !== 'remembered' || parsePrincipal(row.principal)?.kind !== 'site') continue
    byCode.set(row.code, (byCode.get(row.code) ?? new Set()).add(row.group))
  }
  return [...byCode].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).slice(0, MAX_ARCHIVED_CODES)
    .map(([code, groups]) => ({ code, groups: [...groups].sort().slice(0, MAX_GROUPS_PER_ARCHIVED_CODE) }))
}

/** The permissions a site holds, as data: grants of one capability merge into one entry, in the order first met. */
export function permissionsOf (
  grants: ReadonlyArray<{ readonly capability: CapabilityKind, readonly patterns: readonly string[] }>,
  declined: readonly CapabilityKind[] | undefined,
  linkSchemes: readonly string[],
  codeGrants: readonly ArchivedCodeGrant[] = []
): PermissionsPart {
  const merged = new Map<CapabilityKind, string[]>()
  for (const grant of grants) {
    const patterns = merged.get(grant.capability) ?? []
    for (const pattern of grant.patterns) if (!patterns.includes(pattern)) patterns.push(pattern)
    merged.set(grant.capability, patterns)
  }
  return {
    capabilities: [...merged].map(([capability, patterns]) => ({ capability, patterns })),
    declined: [...new Set(declined ?? [])].sort(),
    linkSchemes: [...new Set(linkSchemes)].sort(),
    ...(codeGrants.length === 0 ? {} : { codeGrants })
  }
}

/** The reference to a site's offline copy: what it was and where it came from. */
export function keptOfflineOf (pin: Pick<PinRecord, 'version' | 'bundleHash' | 'pinnedAt' | 'content'> | null): KeptOfflineReference | null {
  if (pin === null) return null
  return { version: pin.version, root: pin.content === undefined ? null : `cid:${pin.content.cid}`, bundleHash: pin.bundleHash, pinnedAt: pin.pinnedAt }
}

export interface ManifestInput {
  readonly origin: string
  readonly name: string
  readonly exportedAt: Date
  readonly orivonVersion: string
  readonly files: SiteExportManifest['files']
  readonly storage: StorageInventory | { readonly leftOut: StorageLeftOut }
  readonly permissions: PermissionsPart
  readonly keptOffline: KeptOfflineReference | null
}

/** A name the site gave itself is data: control characters go and its length is bounded. */
function cleanName (name: string): string {
  // eslint-disable-next-line no-control-regex
  return name.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, MAX_SITE_NAME_CHARS)
}

export function buildManifest (input: ManifestInput): SiteExportManifest {
  return {
    format: SITE_EXPORT_FORMAT,
    origin: input.origin,
    name: cleanName(input.name),
    exportedAt: input.exportedAt.toISOString(),
    orivonVersion: input.orivonVersion,
    files: input.files,
    storage: input.storage,
    permissions: input.permissions,
    keptOffline: input.keptOffline
  }
}

export const serializeManifest = (manifest: SiteExportManifest): string => `${JSON.stringify(manifest, null, 2)}\n`

export type ManifestRead =
  | { readonly ok: true, readonly manifest: SiteExportManifest, readonly notUnderstood: readonly string[] }
  | { readonly ok: false, readonly reason: string }

const KNOWN_MEMBERS = new Set(['format', 'origin', 'name', 'exportedAt', 'orivonVersion', 'files', 'storage', 'permissions', 'keptOffline'])
const KNOWN_PERMISSION_LISTS = new Set(['capabilities', 'declined', 'linkSchemes', 'codeGrants'])

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isCount = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value) && value >= 0
const INVENTORY_COUNTS = ['cookies', 'localStorageItems', 'databases', 'records', 'bytes'] as const
const isStrings = (value: unknown): value is string[] => Array.isArray(value) && value.every((item) => typeof item === 'string')

function readStorage (storage: unknown): SiteExportManifest['storage'] | undefined {
  if (!isRecord(storage)) return undefined
  if (typeof storage['leftOut'] === 'string') return { leftOut: storage['leftOut'].slice(0, 40) }
  if (!INVENTORY_COUNTS.every((key) => isCount(storage[key]))) return undefined
  return { cookies: storage['cookies'] as number, localStorageItems: storage['localStorageItems'] as number, databases: storage['databases'] as number, records: storage['records'] as number, bytes: storage['bytes'] as number }
}

/** `null` stands for a manifest that names no offline copy; undefined for one that names it wrongly. */
function readKeptOffline (kept: unknown): KeptOfflineReference | null | undefined {
  if (kept === null || kept === undefined) return null
  if (!isRecord(kept) || typeof kept['version'] !== 'string' || typeof kept['bundleHash'] !== 'string' || !isCount(kept['pinnedAt'])) return undefined
  if (kept['root'] !== null && typeof kept['root'] !== 'string') return undefined
  return { version: kept['version'], root: kept['root'], bundleHash: kept['bundleHash'], pinnedAt: kept['pinnedAt'] }
}

/** `undefined` for a list or entry that is wrong; a code need not be one this build defines, only well formed. */
function readCodeGrants (list: unknown): ArchivedCodeGrant[] | undefined {
  if (!Array.isArray(list) || list.length > MAX_ARCHIVED_CODES) return undefined
  const seen = new Set<string>()
  const read: ArchivedCodeGrant[] = []
  for (const entry of list as unknown[]) {
    if (!isRecord(entry)) return undefined
    const { code, groups } = entry
    if (typeof code !== 'string' || parseStandardCode(code) === null || seen.has(code)) return undefined
    if (!isStrings(groups) || groups.length === 0 || groups.length > MAX_GROUPS_PER_ARCHIVED_CODE || !groups.every(isGroupId) || new Set(groups).size !== groups.length) return undefined
    seen.add(code)
    read.push({ code, groups })
  }
  return read
}

/**
 * Reads the manifest of an archive as a reader of this major version does: another major version is refused, and a member
 * or permissions list it does not know is ignored and named in `notUnderstood`. Nothing in what it ignores is ever granted.
 * `knows` says whether a capability name is one this build implements; an entry for another is named and left out.
 */
export function parseSiteExportManifest (text: string, knows: (capability: string) => boolean): ManifestRead {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, reason: 'the manifest is not JSON' }
  }
  if (!isRecord(raw) || typeof raw['format'] !== 'string') return { ok: false, reason: 'the manifest names no format' }
  if (raw['format'] !== SITE_EXPORT_FORMAT) {
    return { ok: false, reason: /^orivon-site-export\/\d+$/.test(raw['format']) ? `this archive is ${raw['format'].slice(0, 40)}, which this version of Orivon cannot read` : 'this is not an Orivon site export' }
  }
  const notUnderstood = Object.keys(raw).filter((member) => !KNOWN_MEMBERS.has(member))
  const { origin, name, exportedAt, orivonVersion, files, storage, permissions, keptOffline } = raw
  if (typeof origin !== 'string' || !isStorageOrigin(origin)) return { ok: false, reason: 'the manifest names no site' }
  if (typeof name !== 'string' || typeof exportedAt !== 'string' || typeof orivonVersion !== 'string') return { ok: false, reason: 'the manifest is incomplete' }
  if (!isRecord(files) || !isCount(files['count']) || !isCount(files['bytes'])) return { ok: false, reason: 'the manifest does not count the files' }
  const storageRead = readStorage(storage)
  if (storageRead === undefined) return { ok: false, reason: 'the manifest does not say what became of the storage' }
  const keptRead = readKeptOffline(keptOffline)
  if (keptRead === undefined) return { ok: false, reason: 'the manifest describes the offline copy wrongly' }
  if (!isRecord(permissions) || !Array.isArray(permissions['capabilities']) || !isStrings(permissions['declined']) || !isStrings(permissions['linkSchemes'])) return { ok: false, reason: 'the manifest does not list the permissions' }

  const capabilities: Array<{ capability: CapabilityKind, patterns: string[] }> = []
  for (const entry of permissions['capabilities']) {
    if (!isRecord(entry) || typeof entry['capability'] !== 'string' || !isStrings(entry['patterns'])) return { ok: false, reason: 'a permission in the manifest is malformed' }
    if (knows(entry['capability'])) capabilities.push({ capability: entry['capability'] as CapabilityKind, patterns: entry['patterns'] })
    else notUnderstood.push(`permissions.capabilities.${entry['capability'].slice(0, 40)}`)
  }
  for (const list of Object.keys(permissions)) if (!KNOWN_PERMISSION_LISTS.has(list)) notUnderstood.push(`permissions.${list}`)

  const codeGrants = permissions['codeGrants'] === undefined ? [] : readCodeGrants(permissions['codeGrants'])
  if (codeGrants === undefined) return { ok: false, reason: 'a code grant in the manifest is malformed' }

  const declined = permissions['declined'].filter(knows) as CapabilityKind[]
  for (const capability of permissions['declined']) if (!knows(capability)) notUnderstood.push(`permissions.declined.${capability.slice(0, 40)}`)
  const manifest: SiteExportManifest = {
    format: SITE_EXPORT_FORMAT,
    origin,
    name,
    exportedAt,
    orivonVersion,
    files: { count: files['count'], bytes: files['bytes'], ...(isCount(files['skipped']) ? { skipped: files['skipped'] } : {}) },
    storage: storageRead,
    permissions: { capabilities, declined, linkSchemes: permissions['linkSchemes'], ...(codeGrants.length === 0 ? {} : { codeGrants }) },
    keptOffline: keptRead
  }
  return { ok: true, manifest, notUnderstood }
}
