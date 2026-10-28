// Exporting a site's data as one archive: its files, its browser storage while no tab of the site is open, the permissions
// it holds and a reference to its offline copy. Every dependency is a parameter; the real ones are built in web3site-data-runner.ts.
import { basename } from 'node:path'
import type { CapabilityKind } from '../../contracts/manifest.js'
import type { CodeGrant } from '../../broker/grants/code-grant-storage.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import type { StorageInventory } from '../site-storage/site-storage-format.js'
import type { ExportResult, StorageSink } from '../site-storage/site-storage-runner.js'
import { MAX_STORAGE_BYTES } from '../site-storage/site-storage-format.js'
import { MANIFEST_PATH, MANIFEST_RESERVE_BYTES, MAX_EXPORT_BYTES, buildManifest, checkWrittenEntry, codeGrantsOf, createBudget, keptOfflineOf, permissionsOf, serializeManifest } from './site-archive.js'
import type { StorageLeftOut } from './site-archive.js'
import type { ArchiveEntry, ReadFilesResult } from './site-archive-runner.js'
import type { SiteBusy } from './site-busy.js'

export type ExportFailure = 'private' | 'cancelled' | 'too-large' | 'failed'

export type ExportReply =
  | { readonly ok: true, readonly fileName: string, readonly included: { readonly files: number, readonly storage: boolean }, readonly leftOut?: StorageLeftOut }
  | { readonly ok: false, readonly reason: ExportFailure }

/** `C` is whatever says which window asked, handed back to `pickSave` untouched. */
export interface ExportDeps<C> {
  readonly isPrivate: boolean
  /** Asks where to save, proposing `defaultName`; undefined when the person cancels. */
  readonly pickSave: (defaultName: string, caller: C) => Promise<string | undefined>
  readonly busy: (origin: string) => Promise<SiteBusy>
  /** Whether the site's storage is the browser's own, shared with other sites, so it is not the site's to take. */
  readonly sharesStorage?: (origin: string) => boolean
  readonly readFiles: (origin: string, maxBytes: number, exclude: string) => Promise<ReadFilesResult>
  readonly exportStorage: (origin: string, sink: StorageSink, options: { readonly maxBytes: number }) => Promise<ExportResult>
  readonly writeArchive: (target: string, entries: readonly ArchiveEntry[]) => Promise<void>
  readonly grants: (origin: string) => Promise<ReadonlyArray<{ readonly capability: CapabilityKind, readonly patterns: readonly string[] }>>
  /** The code grants the broker lists for the site (`broker.use.granted`); the archive keeps the remembered ones of the site itself. */
  readonly codeGrants: (origin: string) => ReadonlyArray<Pick<CodeGrant, 'principal' | 'code' | 'group' | 'duration'>>
  readonly declined: (origin: string) => Promise<readonly CapabilityKind[] | undefined>
  readonly linkSchemes: (origin: string) => readonly string[]
  readonly pin: (origin: string) => Promise<Pick<PinRecord, 'version' | 'bundleHash' | 'pinnedAt' | 'content'> | null>
  /** The name the site gives itself, or undefined. */
  readonly siteName: (origin: string) => Promise<string | undefined>
  /** The site as a person reads it: its domain. */
  readonly display: (origin: string) => string
  readonly now: () => Date
  readonly orivonVersion: string
}

/** What a person is offered as the name of the file: the domain and the day, with nothing a file name cannot hold. */
export function defaultExportName (display: string, now: Date): string {
  const domain = display.replace(/^https:\/\//, '').replace(/[^A-Za-z0-9._-]+/g, '-').replace(/^[-.]+|-+$/g, '').slice(0, 100)
  return `${domain === '' ? 'site' : domain}-${now.toISOString().slice(0, 10)}.orivon-site.zip`
}

/** Collects a storage copy in memory as archive entries. */
function collectingSink (): { sink: StorageSink, entries: ArchiveEntry[] } {
  const entries: ArchiveEntry[] = []
  return {
    entries,
    sink: {
      write: async (path, data) => {
        if (!checkWrittenEntry(path).ok) throw new Error(`storage path ${path} is not one an export writes`)
        entries.push({ name: path, data: Buffer.from(data) })
        await Promise.resolve()
      }
    }
  }
}

/** The exporter: one export of a site at a time. */
export function createExporter<C> (deps: ExportDeps<C>): (origin: string, caller: C) => Promise<ExportReply> {
  const running = new Set<string>()
  return async (origin, caller) => {
    if (deps.isPrivate) return { ok: false, reason: 'private' }
    if (running.has(origin)) return { ok: false, reason: 'failed' }
    running.add(origin)
    try {
      return await exportOnce(deps, origin, caller)
    } catch (error) {
      console.error('[web3site-data] export failed', error)
      return { ok: false, reason: 'failed' }
    } finally {
      running.delete(origin)
    }
  }
}

async function exportOnce<C> (deps: ExportDeps<C>, origin: string, caller: C): Promise<ExportReply> {
  const now = deps.now()
  const target = await deps.pickSave(defaultExportName(deps.display(origin), now), caller)
  if (target === undefined) return { ok: false, reason: 'cancelled' }

  const budget = createBudget(MAX_EXPORT_BYTES - MANIFEST_RESERVE_BYTES)
  const files = await deps.readFiles(origin, budget.left(), target)
  if (!files.ok) return { ok: false, reason: 'too-large' }
  budget.spend(files.bytes)

  const { storage, entries: storageEntries } = await copyStorage(deps, origin, budget.left())
  const leftOut = 'leftOut' in storage ? storage.leftOut : undefined
  const manifest = buildManifest({
    origin,
    name: await deps.siteName(origin) ?? deps.display(origin),
    exportedAt: now,
    orivonVersion: deps.orivonVersion,
    files: { count: files.entries.length, bytes: files.bytes, ...(files.skipped > 0 ? { skipped: files.skipped } : {}) },
    storage,
    permissions: permissionsOf(await deps.grants(origin), await deps.declined(origin), deps.linkSchemes(origin), codeGrantsOf(deps.codeGrants(origin))),
    keptOffline: keptOfflineOf(await deps.pin(origin))
  })
  await deps.writeArchive(target, [{ name: MANIFEST_PATH, data: Buffer.from(serializeManifest(manifest)) }, ...files.entries, ...storageEntries])
  return { ok: true, fileName: basename(target), included: { files: files.entries.length, storage: leftOut === undefined }, ...(leftOut === undefined ? {} : { leftOut }) }
}

interface StorageCopy {
  readonly storage: StorageInventory | { readonly leftOut: StorageLeftOut }
  readonly entries: readonly ArchiveEntry[]
}

/** The site's browser storage as archive entries, or the reason it is left out. A failure that is not a reason to leave it out throws. */
async function copyStorage<C> (deps: ExportDeps<C>, origin: string, room: number): Promise<StorageCopy> {
  const left = (leftOut: StorageLeftOut): StorageCopy => ({ storage: { leftOut }, entries: [] })
  const busy = await deps.busy(origin)
  if (deps.sharesStorage?.(origin) === true) return left('shared-storage')
  if (busy === 'open' || busy === 'background') return left(busy)
  if (room <= 0) return left('too-large')
  const { sink, entries } = collectingSink()
  const copy = await deps.exportStorage(origin, sink, { maxBytes: Math.min(MAX_STORAGE_BYTES, room) })
  if (!copy.ok) {
    if (copy.reason === 'too-large') return left('too-large')
    if (copy.reason === 'busy') return left('open')
    throw new Error(`storage copy failed: ${copy.reason} ${copy.detail ?? ''}`)
  }
  // A tab may have opened while the copy ran: what it read can then be older than what the tab wrote.
  if (await deps.busy(origin) === 'open') return left('open')
  return { storage: copy.inventory, entries }
}
