// Importing into a site's data from outside: an export made by Orivon (its files, browser storage and permissions) or a plain
// folder (its files only). Every dependency is a parameter; the real ones are built in web3site-data-runner.ts.
import { basename } from 'node:path'
import type { CapabilityKind } from '../../contracts/manifest.js'
import type { CodeGrantPlan } from '../../broker/use-contracts.js'
import type { FactsOf } from '../consent/code-grant-words.js'
import { pairsOf } from '../consent/code-row-pairs.js'
import type { RowPairs } from '../consent/code-row-pairs.js'
import type { RiskLevel } from '../consent/risk-scale.js'
import { MAX_CHOICES } from '../shell/question/question-spec.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { StorageSource } from '../site-storage/site-storage-runner.js'
import { archiveReplaceQuestion, archivedCodeOffer, folderReplaceQuestion, importChoiceQuestion, permissionsQuestion } from './import-questions.js'
import type { ImportFolder, ImportWalk } from './import-folder.js'
import type { SwapOptions, SwapResult } from './files-swap.js'
import type { ReadSiteArchive, SiteArchive } from './site-archive-reader.js'
import type { SiteBusy } from './site-busy.js'

export type ImportFailure =
  | 'private' | 'open' | 'background' | 'copying' | 'no-files'
  | 'cancelled' | 'too-many' | 'too-large' | 'link' | 'special' | 'name' | 'quota' | 'failed'
  | 'other-origin' | 'not-export' | 'newer' | 'damaged'

/** What an import left for the person to know beyond "it worked". */
export type ImportNote = 'kept-offline' | 'permissions-not-registered'

export type ImportReply =
  | { readonly ok: true, readonly kind: 'folder', readonly imported: { readonly files: number, readonly bytes: number }, readonly source: string }
  | {
    readonly ok: true
    readonly kind: 'archive'
    readonly imported: { readonly files: number, readonly bytes: number }
    readonly source: string
    /** Whether the export's browser storage came in: it can be missing from the export, or the site opened before it could be written. */
    readonly storage: 'imported' | 'not-in-export' | 'busy' | 'failed'
    /** How many permissions the person gave back. */
    readonly permissions: number
    readonly notes: readonly ImportNote[]
    /** How many parts of the export this version does not understand. */
    readonly notUnderstood: number
  }
  | { readonly ok: false, readonly reason: ImportFailure, /** The entry, the other site, the words of the damage, or the quota in bytes. */ readonly detail?: string | number, /** For `quota`: what the import would have kept. */ readonly size?: number }

/** What a browser storage copy holds, as its checked files say. */
export interface StorageCounts {
  readonly cookies: number
  readonly databases: number
  readonly localStorageItems: number
}

/** One permission row of the key popup, as the importer needs it. */
export interface PermissionRow {
  readonly capability: CapabilityKind
  readonly on: boolean
  readonly canTurnOn: boolean
  readonly warning: boolean
  readonly message: string
  readonly detail?: string
  /** The level the risk table gives what the row offers. */
  readonly risk: RiskLevel
  /** What the row offered, handed back so the switch can tell the manifest moved meanwhile. */
  readonly patterns: readonly string[]
}

/** `C` is whatever says which window asked, handed back to the pickers and the questions untouched. */
export interface ImportDeps<C> {
  readonly isPrivate: boolean
  readonly busy: (origin: string) => Promise<SiteBusy>
  /** Whether the site declares, holds or already has files: a folder has nothing to fill for a site that keeps none. */
  readonly keepsFiles: (origin: string) => Promise<boolean>
  /** The domain as a person reads it. */
  readonly display: (origin: string) => string
  readonly pickFolder: (title: string, caller: C) => Promise<string | undefined>
  readonly pickFile: (title: string, caller: C) => Promise<string | undefined>
  readonly walk: (folder: string) => Promise<ImportWalk>
  readonly copyFolder: (source: string, folder: ImportFolder, staged: string) => Promise<number>
  readonly readArchive: (path: string, origin: string) => Promise<ReadSiteArchive>
  /** Reads and checks an archive's browser storage whole without writing anything, and says what the checked files hold. */
  readonly checkStorage: (origin: string, source: StorageSource) => Promise<{ readonly ok: true, readonly counts: StorageCounts } | { readonly ok: false, readonly detail: string }>
  /** Replaces the site's browser storage; `mayWrite` is asked right before the old storage is emptied. */
  readonly importStorage: (origin: string, source: StorageSource, mayWrite: () => Promise<boolean>) => Promise<{ readonly ok: true } | { readonly ok: false, readonly reason: string }>
  readonly ask: (spec: QuestionSpec, caller: C) => Promise<QuestionResult>
  /** What the site's manifest lets it keep (`fs.quotaBytes`); undefined for no limit or an unknown manifest. */
  readonly quotaBytes: (origin: string) => Promise<number | undefined>
  /** `options.busy` is asked once the files are staged, right before the swap, so the swap stops for a site opened meanwhile. */
  readonly replaceFiles: (origin: string, write: (staged: string) => Promise<number>, options: SwapOptions) => Promise<SwapResult>
  /** The rows the site's current version shows, or undefined when it is not registered this run or its manifest is not known. */
  readonly permissionRows: (origin: string) => Promise<readonly PermissionRow[] | undefined>
  /** Switches one permission on through the path the Settings switch takes; true when it was given. */
  readonly givePermission: (origin: string, row: PermissionRow) => Promise<boolean>
  readonly recordDeclined: (origin: string, capabilities: readonly CapabilityKind[]) => Promise<void>
  /** What the registry says of these codes for the site (`broker.use.plan`): which it defines, with which groups, and which the site holds. */
  readonly codeGrantPlan: (origin: string, codes: readonly string[]) => CodeGrantPlan
  readonly codeFactsOf: FactsOf
  /** Asks the score providers to rate the connection of what would answer each code, so the question reads settled levels; a failure leaves the question as it stands. */
  readonly refreshConnections: (codes: readonly string[]) => Promise<void>
  /** Remembers `groups` of `code` for the site, as the Allow button of the code prompt does; false when the broker refused. */
  readonly giveCodeGrant: (origin: string, code: string, groups: readonly string[]) => boolean
  /** Whether Orivon holds an offline copy of the site now. */
  readonly keptOffline: (origin: string) => Promise<boolean>
  /** Tells the Settings page the site's numbers moved. */
  readonly changed: () => void
}

const CHOOSE_EXPORT = 0
const CHOOSE_FOLDER = 1

/** The busy reasons an import is refused for. */
const busyFailure = (busy: SiteBusy): ImportFailure | undefined => busy === null ? undefined : busy

/** The importer: one import into a site at a time. */
export function createImporter<C> (deps: ImportDeps<C>): (origin: string, caller: C) => Promise<ImportReply> {
  const running = new Set<string>()
  return async (origin, caller) => {
    if (deps.isPrivate) return { ok: false, reason: 'private' }
    if (running.has(origin)) return { ok: false, reason: 'failed' }
    running.add(origin)
    try {
      return await importOnce(deps, origin, caller)
    } catch (error) {
      console.error('[web3site-data] import failed', error)
      return { ok: false, reason: 'failed' }
    } finally {
      running.delete(origin)
    }
  }
}

async function importOnce<C> (deps: ImportDeps<C>, origin: string, caller: C): Promise<ImportReply> {
  const busyNow = busyFailure(await deps.busy(origin))
  if (busyNow !== undefined) return { ok: false, reason: busyNow }
  const chosen = await deps.ask(importChoiceQuestion(deps.display(origin)), caller)
  if (chosen.clicked !== true) return { ok: false, reason: 'cancelled' }
  if (chosen.response === CHOOSE_FOLDER) return await importFolder(deps, origin, caller)
  if (chosen.response === CHOOSE_EXPORT) return await importArchive(deps, origin, caller)
  return { ok: false, reason: 'cancelled' }
}

async function importFolder<C> (deps: ImportDeps<C>, origin: string, caller: C): Promise<ImportReply> {
  if (!await deps.keepsFiles(origin)) return { ok: false, reason: 'no-files' }
  const domain = deps.display(origin)
  const source = await deps.pickFolder(`Import a folder into ${domain}`, caller)
  if (source === undefined) return { ok: false, reason: 'cancelled' }
  const walked = await deps.walk(source)
  if (!walked.ok) return 'name' in walked ? { ok: false, reason: walked.reason, detail: walked.name } : { ok: false, reason: walked.reason === 'unreadable' ? 'failed' : walked.reason }

  const quota = await deps.quotaBytes(origin)
  if (quota !== undefined && walked.folder.bytes > quota) return { ok: false, reason: 'quota', detail: quota, size: walked.folder.bytes }

  const name = basename(source)
  const answer = await deps.ask(folderReplaceQuestion(domain, name, walked.folder.files.length, walked.folder.bytes), caller)
  if (answer.response !== 0 || answer.clicked !== true) return { ok: false, reason: 'cancelled' }

  // Time has passed: a tab may have been opened while the person read the question.
  const busyAfter = busyFailure(await deps.busy(origin))
  if (busyAfter !== undefined) return { ok: false, reason: busyAfter }

  const swapped = await deps.replaceFiles(origin, async (staged) => await deps.copyFolder(source, walked.folder, staged), { quotaBytes: quota, busy: async () => await deps.busy(origin) })
  if (!swapped.ok) return swapFailure(swapped, quota, walked.folder.bytes)
  deps.changed()
  return { ok: true, kind: 'folder', imported: { files: walked.folder.files.length, bytes: swapped.bytes }, source: name }
}

function swapFailure (swapped: Extract<SwapResult, { ok: false }>, quota: number | undefined, size: number): ImportReply {
  if (swapped.reason === 'busy') return { ok: false, reason: swapped.busy }
  return swapped.reason === 'quota' && quota !== undefined ? { ok: false, reason: 'quota', detail: quota, size: swapped.bytes ?? size } : { ok: false, reason: 'failed' }
}

async function importArchive<C> (deps: ImportDeps<C>, origin: string, caller: C): Promise<ImportReply> {
  const domain = deps.display(origin)
  const path = await deps.pickFile(`Import into ${domain}`, caller)
  if (path === undefined) return { ok: false, reason: 'cancelled' }
  const read = await deps.readArchive(path, origin)
  if (!read.ok) return read.reason === 'unreadable' ? { ok: false, reason: 'failed' } : { ok: false, reason: read.reason, detail: read.detail }
  const { archive } = read

  const quota = await deps.quotaBytes(origin)
  if (quota !== undefined && archive.fileBytes > quota) return { ok: false, reason: 'quota', detail: quota, size: archive.fileBytes }
  // The browser storage is read whole and checked before the person is asked: nothing damaged is offered. The question
  // states what the checked files hold, because the manifest's own counts are the export's claim, not what gets written.
  let checkedStorage: StorageCounts | null = null
  if (archive.storageSource !== undefined) {
    const checked = await deps.checkStorage(origin, archive.storageSource)
    if (!checked.ok) return { ok: false, reason: 'damaged', detail: checked.detail }
    checkedStorage = checked.counts
  }

  const fileName = basename(path)
  const answer = await deps.ask(archiveReplaceQuestion(domain, {
    fileName,
    files: archive.files.length,
    fileBytes: archive.fileBytes,
    storage: checkedStorage,
    exportedAt: archive.manifest.exportedAt
  }), caller)
  if (answer.response !== 0 || answer.clicked !== true) return { ok: false, reason: 'cancelled' }

  const busyAfter = busyFailure(await deps.busy(origin))
  if (busyAfter !== undefined) return { ok: false, reason: busyAfter }
  const swapped = await deps.replaceFiles(origin, async (staged) => await archive.writeFiles(staged), { quotaBytes: quota, busy: async () => await deps.busy(origin) })
  if (!swapped.ok) return swapFailure(swapped, quota, archive.fileBytes)

  const storage = await importStorage(deps, origin, archive)
  const given = await restorePermissions(deps, origin, archive, caller)
  deps.changed()
  const notes: ImportNote[] = []
  if (archive.manifest.keptOffline !== null && !await deps.keptOffline(origin)) notes.push('kept-offline')
  if (given.notRegistered) notes.push('permissions-not-registered')
  return { ok: true, kind: 'archive', imported: { files: archive.files.length, bytes: swapped.bytes }, source: fileName, storage, permissions: given.count, notes, notUnderstood: archive.notUnderstood.length }
}

async function importStorage<C> (deps: ImportDeps<C>, origin: string, archive: SiteArchive): Promise<'imported' | 'not-in-export' | 'busy' | 'failed'> {
  if (archive.storageSource === undefined) return 'not-in-export'
  // A tab may have opened since the question: the storage is written only if nothing uses the site right before it is emptied.
  const result = await deps.importStorage(origin, archive.storageSource, async () => await deps.busy(origin) === null)
  if (result.ok) return 'imported'
  return result.reason === 'busy' ? 'busy' : 'failed'
}

const SCHEME_SHAPE = /^[a-z][a-z0-9+.-]{0,31}$/
const MAX_SCHEMES_NAMED = 8

/** The archive is untrusted: only a plain scheme name reaches the sentence the person reads. */
function usableSchemes (schemes: readonly string[]): readonly string[] {
  return schemes.filter((scheme) => SCHEME_SHAPE.test(scheme)).slice(0, MAX_SCHEMES_NAMED)
}

/** Puts the archived permissions and code grants to the person again, bounded by what the site's current version still asks for and the registry still describes. */
async function restorePermissions<C> (deps: ImportDeps<C>, origin: string, archive: SiteArchive, caller: C): Promise<{ count: number, notRegistered: boolean }> {
  const archived = archive.manifest.permissions
  const archivedCodes = archived.codeGrants ?? []
  if (archived.capabilities.length === 0 && archived.declined.length === 0 && archivedCodes.length === 0) return { count: 0, notRegistered: false }
  const rows = await deps.permissionRows(origin)
  if (rows === undefined) return { count: 0, notRegistered: archived.capabilities.length > 0 || archivedCodes.length > 0 }

  const held = new Set(archived.capabilities.map((entry) => entry.capability))
  const offered = rows.filter((row) => held.has(row.capability) && (row.canTurnOn || row.on))
  const plan = archivedCodes.length === 0 ? undefined : deps.codeGrantPlan(origin, archivedCodes.map((entry) => entry.code))
  const named = new Map(archivedCodes.map((entry) => [entry.code, new Set(entry.groups)]))
  const toRate = plan?.codes
    .filter((entry) => entry.known && entry.groups.some((group) => !group.alreadyGranted && named.get(entry.code)?.has(group.id) === true))
    .map((entry) => entry.code) ?? []
  if (toRate.length > 0) await deps.refreshConnections(toRate).catch(() => {})
  const codes = plan === undefined
    ? { choices: [], rows: [], undescribed: [] }
    : archivedCodeOffer(archivedCodes, plan, deps.codeFactsOf, MAX_CHOICES - offered.length)
  if (offered.length === 0 && codes.choices.length === 0) {
    return { count: 0, notRegistered: false }
  }
  const answer = await deps.ask(permissionsQuestion(deps.display(origin), {
    rows: offered.map((row) => ({ capability: row.capability, message: row.message, warning: row.warning, risk: row.risk, ...(row.detail === undefined ? {} : { detail: row.detail }) })),
    notOffered: held.size - offered.length,
    linkSchemes: usableSchemes(archived.linkSchemes),
    codeChoices: codes.choices,
    undescribedCodes: codes.undescribed
  }), caller)
  if (answer.response !== 0 || answer.clicked !== true) return { count: 0, notRegistered: false }

  await deps.recordDeclined(origin, archived.declined)
  const chosen = new Set(answer.chosen ?? [])
  let count = 0
  for (const row of offered) if (chosen.has(row.capability) && await deps.givePermission(origin, row)) count += 1
  return { count: count + giveCodeGroups(deps, origin, codes.choices.flatMap((choice, index) => chosen.has(choice.id) ? [codes.rows[index]] : [])), notRegistered: false }
}

/** Gives the chosen groups, every group a row stands for included, one grant per code, and counts the groups the broker took. */
function giveCodeGroups<C> (deps: ImportDeps<C>, origin: string, chosen: ReadonlyArray<RowPairs | undefined>): number {
  const byCode = new Map<string, string[]>()
  for (const row of chosen) for (const { code, group } of row === undefined ? [] : pairsOf(row)) if (group !== undefined) byCode.set(code, [...byCode.get(code) ?? [], group])
  let count = 0
  for (const [code, groups] of byCode) if (deps.giveCodeGrant(origin, code, groups)) count += groups.length
  return count
}
