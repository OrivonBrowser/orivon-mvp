// The one-time rewrite of every stored pin and pending consent from schema 1 to schema 2, all or none, and what a report says of it.
//
// The files are the apps' (`<apps>/<origin hash>/pin.json` and `pending.json`) and the integrations' bundle store's (`<bundles>/<origin hash>/pin.json`
// and, for each earlier tree a record still names, `<bundles>/<origin hash>/kept/<digest>/pin.json`); the marker, `<apps>/pin-format.json`, says where the
// rewrite stands. Judge: every file is read and translated first, which writes nothing; one that fits no form of this build stops the run there, with every file as it was.
// Stage: each translation is written beside its file as `<file>.next`, then read back with the schema 2 reader. Any failure removes every `.next` of the run and leaves
// every file as it was. Commit: the marker says `committing`, then each `.next` is renamed over its file (one atomic rename each), but only when the file still holds what
// the `.next` was made from: a file written or removed since (an app settled, updated or deleted) is staged again from what it holds now, or left as it is. Then the marker says
// `done` and the run is never made again. A crash while staging leaves `.next` files that the next start removes; a crash while committing is finished by the next start, which
// commits what is left by the same rule. Readers take both schemas throughout, so an app loads whatever the state is. Nothing here reads the network.

import { mkdir, open, readdir, readFile, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { isFiniteNumber, isString, ownProperty } from '../../broker/policy/own-property.js'
import { parseContentAddress, parsePinRecord, PIN_SCHEMA_VERSION } from '../../broker/policy/pin.js'
import { parsePending } from '../pending-consent.js'
import { renameOver } from './rename-over.js'

/** The file in the apps folder that says where the rewrite stands. */
export const PIN_FORMAT_MARKER = 'pin-format.json'

const NEXT = '.next'
const RECORDS = [{ name: 'pin.json', kind: 'pin' }, { name: 'pending.json', kind: 'pending' }] as const

export type PinRecordKind = typeof RECORDS[number]['kind']

/** Why a run did not finish, as a report states it: closed words, never a file, an app or a path. */
export const PIN_FORMAT_REASONS = ['unreadable', 'unfit', 'unwritable', 'changed', 'commit', 'other'] as const
export type PinFormatReason = typeof PIN_FORMAT_REASONS[number]

/** Which file a count in a report is of, in closed words: an installed app's pin, a consent waiting, a pin of the integrations' bundle store, a pin of an earlier tree it keeps. */
export const PIN_FORMAT_KINDS = ['pin', 'pending', 'bundle', 'kept'] as const
export type PinFormatKind = typeof PIN_FORMAT_KINDS[number]
export type PinFormatCounts = Readonly<Partial<Record<PinFormatKind, number>>>

/** `idle`: no rewrite has run in this process. `running`, `done`; `failed`: the last run did not finish, and the next start tries again. */
export type PinFormatState = 'idle' | 'running' | 'done' | 'failed'

/**
 * What a report says of the rewrite: counts and closed words. `rewritten`: the files rewritten in this process; `skipped`: the files this build reads in no schema, left as they are;
 * `unfit`: for a run that stopped as `unfit`, how many files of each kind fit no form; `earlierRead`: the files read in the earlier form in this process.
 */
export interface PinFormatReading {
  readonly state: PinFormatState
  readonly attempts: number
  readonly reason?: PinFormatReason
  readonly rewritten: number
  readonly skipped: number
  readonly unfit?: PinFormatCounts
  readonly earlierRead: number
}

export interface PinFormatOptions {
  /** The profile's `apps/` folder: holds the marker. */
  readonly apps: string
  /** The integrations' bundle store (`integrations/bundles/`), when the profile has one to look in. */
  readonly bundles?: string
  readonly now: () => number
  /** Where a line of the run goes: closed words and counts, never an app. */
  readonly log?: (line: string) => void
  /** Runs between the last file staged and the check that none changed: a test's way to make a write land there. Never set outside a test. */
  readonly afterStaging?: () => Promise<void>
}

/** The files seen in the earlier form in this process, by where they are: only their number is ever reported. */
const earlier = new Set<string>()

let last: PinFormatReading = { state: 'idle', attempts: 0, rewritten: 0, skipped: 0, earlierRead: 0 }

/** The reading for a report, as of now. */
export function pinFormatReading (): PinFormatReading {
  return { ...last, earlierRead: earlier.size }
}

/** Whether `raw` is a pin or pending consent in the earlier form: a pin of schema 1, a pending consent of schema 1 or with no schema. */
function isEarlierForm (kind: PinRecordKind, raw: unknown): boolean {
  if (typeof raw !== 'object' || raw === null) return false
  return ownProperty(raw, 'schema', isFiniteNumber) === 1 || (kind === 'pending' && !Object.hasOwn(raw, 'schema'))
}

/** Notes that the file at `path`, just read as `raw`, was in the earlier form. */
export function noteIfEarlierForm (kind: PinRecordKind, path: string, raw: unknown): void {
  if (isEarlierForm(kind, raw)) earlier.add(path)
}

const rewriting = new Map<string, Promise<unknown>>()

/** Resolves once no rewrite is running over `root`: every write of a pin or a pending consent there waits for it, so none interleaves. */
export async function whenPinFormatSettled (root: string): Promise<void> {
  const run = rewriting.get(resolve(root))
  if (run !== undefined) await run
}

export type Verdict =
  | { readonly kind: 'current' }
  | { readonly kind: 'skipped' }
  | { readonly kind: 'unfit' }
  | { readonly kind: 'next', readonly text: string, readonly content: string | undefined }

/** `text` as the schema 2 file its record becomes: untouched fields stay as they were, `schema` is 2 and `content`, when there is one, is in the strict form. Pure. */
export function translate (kind: PinRecordKind, text: string): Verdict {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { kind: 'skipped' }
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { kind: 'skipped' }
  if (isCurrentForm(raw)) return { kind: 'current' }
  if (!isEarlierForm(kind, raw)) return { kind: 'skipped' }
  const read = kind === 'pin' ? parsePinRecord(raw) : parsePending(raw)?.read
  if (read === null || read === undefined) return { kind: 'skipped' }
  const strict = read.content === undefined ? undefined : parseContentAddress(read.content, PIN_SCHEMA_VERSION)
  if (strict === null) return { kind: 'unfit' }
  return { kind: 'next', text: JSON.stringify({ ...raw, schema: PIN_SCHEMA_VERSION, ...(strict === undefined ? {} : { content: strict }) }), content: JSON.stringify(strict) }
}

const isCurrentForm = (raw: object): boolean => ownProperty(raw, 'schema', isFiniteNumber) === PIN_SCHEMA_VERSION

/** Whether `text` reads as a record of schema 2 of `kind` with the content `expected` says (none: any content). */
function readsAsSchema2 (kind: PinRecordKind, text: string, expected?: string): boolean {
  try {
    const raw: unknown = JSON.parse(text)
    if (typeof raw !== 'object' || raw === null || !isCurrentForm(raw)) return false
    const read = kind === 'pin' ? parsePinRecord(raw) : parsePending(raw)?.read
    if (read === null || read === undefined) return false
    return expected === undefined || JSON.stringify(read.content) === expected
  } catch {
    return false
  }
}

/** Where a folder is: the apps' folders, the bundle store's, or an earlier tree the bundle store keeps. */
type Root = 'apps' | 'bundles' | 'kept'

interface Slot {
  readonly path: string
  readonly kind: PinRecordKind
  readonly root: Root
  readonly present: boolean
  /** A `.next` sits beside it. */
  readonly next: boolean
}

const kindOfSlot = (slot: Slot): PinFormatKind => slot.kind === 'pending' ? 'pending' : slot.root === 'apps' ? 'pin' : slot.root === 'bundles' ? 'bundle' : 'kept'

/** The record files of one folder, and whether a `.next` sits beside each. */
async function slotsIn (folder: string, root: Root): Promise<readonly Slot[]> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch {
    return []
  }
  return RECORDS.flatMap(({ name, kind }) => names.includes(name) || names.includes(name + NEXT) ? [{ path: join(folder, name), kind, root, present: names.includes(name), next: names.includes(name + NEXT) }] : [])
}

async function directoriesIn (folder: string): Promise<readonly string[]> {
  try {
    return (await readdir(folder, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map((entry) => join(folder, entry.name))
  } catch {
    return []
  }
}

/** Every record file the rewrite covers: the apps' folders, the bundle store's folders, and the earlier trees each of those keeps. */
async function slotsOf (options: PinFormatOptions): Promise<readonly Slot[]> {
  const folders: { readonly folder: string, readonly root: Root }[] = (await directoriesIn(options.apps)).map((folder) => ({ folder, root: 'apps' }))
  if (options.bundles !== undefined) {
    for (const folder of await directoriesIn(options.bundles)) folders.push({ folder, root: 'bundles' }, ...(await directoriesIn(join(folder, 'kept'))).map((kept) => ({ folder: kept, root: 'kept' as const })))
  }
  const slots: Slot[] = []
  for (const { folder, root } of folders) slots.push(...await slotsIn(folder, root))
  return slots
}

/** Writes `text` to `path` and flushes it to the disk before it is read back or renamed. */
async function writeDurably (path: string, text: string): Promise<void> {
  const handle = await open(path, 'w')
  try {
    await handle.writeFile(text, 'utf8')
    await handle.sync()
  } finally {
    await handle.close()
  }
}

interface Marker {
  readonly state: 'committing' | 'done' | 'failed'
  readonly attempts: number
  readonly files: number
  readonly reason?: PinFormatReason
}

async function readMarker (apps: string): Promise<Marker | undefined> {
  try {
    const raw: unknown = JSON.parse(await readFile(join(apps, PIN_FORMAT_MARKER), 'utf8'))
    if (typeof raw !== 'object' || raw === null) return undefined
    const state = ownProperty(raw, 'state', isString)
    const attempts = ownProperty(raw, 'attempts', isFiniteNumber) ?? 0
    const files = ownProperty(raw, 'files', isFiniteNumber) ?? 0
    const reason = ownProperty(raw, 'reason', isString)
    if (state !== 'committing' && state !== 'done' && state !== 'failed') return undefined
    return { state, attempts, files, ...(PIN_FORMAT_REASONS.find((known) => known === reason) === undefined ? {} : { reason: reason as PinFormatReason }) }
  } catch {
    return undefined
  }
}

async function writeMarker (options: PinFormatOptions, marker: Marker): Promise<void> {
  await mkdir(options.apps, { recursive: true })
  const path = join(options.apps, PIN_FORMAT_MARKER)
  await writeDurably(path + '.tmp', JSON.stringify({ state: marker.state, format: PIN_SCHEMA_VERSION, attempts: marker.attempts, at: options.now(), files: marker.files, ...(marker.reason === undefined ? {} : { reason: marker.reason }) }))
  await renameOver(path + '.tmp', path)
}

class Stop extends Error {
  constructor (readonly reason: PinFormatReason, readonly unfit?: PinFormatCounts) {
    super(reason)
  }
}

async function removeNexts (slots: readonly Slot[]): Promise<void> {
  for (const slot of slots) await rm(slot.path + NEXT, { force: true }).catch(() => {})
}

async function readIf (path: string): Promise<string | undefined> {
  try {
    return await readFile(path, 'utf8')
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined
    throw new Stop('unreadable')
  }
}

/** A file read and translated, not yet written: what it held (`from`) and the text and content its `.next` is to hold. */
interface Judged {
  readonly slot: Slot
  readonly from: string
  readonly text: string
  readonly content: string | undefined
}

/**
 * Reads and translates every file and writes none. A file that fits no form stops the run as `unfit`, after every file is read, with how many of each kind: a run that cannot finish costs reads only, at every start until
 * that app is updated, installed again or removed. `skipped` is the number of files this build reads in no schema.
 */
async function judge (slots: readonly Slot[], tally: { skipped: number }): Promise<readonly Judged[]> {
  const judged: Judged[] = []
  const unfit: Partial<Record<PinFormatKind, number>> = {}
  for (const slot of slots) {
    if (!slot.present) continue
    const from = await readIf(slot.path)
    if (from === undefined) continue
    const verdict = translate(slot.kind, from)
    if (verdict.kind === 'skipped') tally.skipped += 1
    else if (verdict.kind === 'unfit') unfit[kindOfSlot(slot)] = (unfit[kindOfSlot(slot)] ?? 0) + 1
    else if (verdict.kind === 'next') judged.push({ slot, from, text: verdict.text, content: verdict.content })
  }
  if (Object.keys(unfit).length > 0) throw new Stop('unfit', unfit)
  return judged
}

/** Writes the translation of `slot` beside it and reads it back with the schema 2 reader; a Stop when either fails. */
async function writeNext (slot: Slot, next: { readonly text: string, readonly content: string | undefined }): Promise<void> {
  try {
    await writeDurably(slot.path + NEXT, next.text)
  } catch {
    throw new Stop('unwritable')
  }
  const back = await readIf(slot.path + NEXT)
  if (back !== next.text || !readsAsSchema2(slot.kind, back, next.content)) throw new Stop('unwritable')
}

/** Writes the `.next` of each file judged, each read back; `owned` takes each slot before its file is written, so a failure leaves the run's files to remove. A Stop at the first failure, or when a file changed since it was read. */
async function stage (options: PinFormatOptions, judged: readonly Judged[], owned: Slot[]): Promise<void> {
  for (const next of judged) {
    owned.push(next.slot)
    await writeNext(next.slot, next)
  }
  await options.afterStaging?.()
  // Nothing wrote to a file since it was read, or it is gone with its app: a write that began before the rewrite did is the one thing the wait on writes cannot hold back.
  for (const { slot, from } of judged) {
    const now = await readIf(slot.path)
    if (now !== undefined && now !== from) throw new Stop('changed')
  }
}

/** How many times a file that keeps changing under its commit is staged again before the run gives up as `changed`. */
const RESTAGE_ROUNDS = 3

/**
 * Renames the `.next` of `slot` over its file, when the file still holds what the `.next` was made from: the translation of the file now is compared with the `.next` at each rename, at a resume as in the run that staged it.
 * A file written since (an app settled, updated or put back) is staged again from what it holds, the `.next` of a file that is gone (its app was deleted) or is in the current form is removed, and a staged file that does
 * not read as schema 2 is dropped. Returns whether a file was renamed.
 */
async function commitOne (slot: Slot): Promise<boolean> {
  for (let round = 0; round < RESTAGE_ROUNDS; round += 1) {
    const staged = await readIf(slot.path + NEXT)
    if (staged === undefined) return false
    const current = readsAsSchema2(slot.kind, staged) ? await readIf(slot.path) : undefined
    const verdict = current === undefined ? undefined : translate(slot.kind, current)
    if (verdict?.kind === 'unfit') throw new Stop('unfit', { [kindOfSlot(slot)]: 1 })
    if (verdict?.kind !== 'next') {
      await rm(slot.path + NEXT, { force: true })
      return false
    }
    if (verdict.text !== staged) {
      await writeNext(slot, verdict)
      continue
    }
    try {
      await renameOver(slot.path + NEXT, slot.path)
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Stop('commit')
      return false
    }
  }
  throw new Stop('changed')
}

/** Commits each `.next` of `slots`: how many were renamed, and how many were dropped as no longer apt. */
async function commit (slots: readonly Slot[]): Promise<{ readonly renamed: number, readonly dropped: number }> {
  let renamed = 0
  let dropped = 0
  for (const slot of slots) {
    if (await commitOne(slot)) renamed += 1
    else dropped += 1
  }
  return { renamed, dropped }
}

async function run (options: PinFormatOptions): Promise<void> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const marker = await readMarker(options.apps)
  if (marker?.state === 'done') {
    last = { state: 'done', attempts: marker.attempts, rewritten: 0, skipped: 0, earlierRead: 0 }
    return
  }
  const attempts = (marker?.attempts ?? 0) + 1
  last = { state: 'running', attempts, rewritten: 0, skipped: 0, earlierRead: 0 }
  // The `.next` files this run wrote or is finishing, and whether the marker says `committing` (the next start then finishes them).
  const owned: Slot[] = []
  let committing = false
  const tally = { skipped: 0 }
  try {
    const slots = await slotsOf(options)
    let files: number
    if (marker?.state === 'committing') {
      committing = true
      owned.push(...slots.filter((slot) => slot.next))
      files = Math.max(0, marker.files - (await commit(owned)).dropped)
    } else {
      await removeNexts(slots.filter((slot) => slot.next))
      const judged = await judge(slots, tally)
      await stage(options, judged, owned)
      if (tally.skipped > 0) log(`[loader] pin format: ${tally.skipped} stored records are none this build reads and stay as they are`)
      await writeMarker(options, { state: 'committing', attempts, files: judged.length })
      committing = true
      files = (await commit(owned)).renamed
    }
    await writeMarker(options, { state: 'done', attempts, files })
    last = { state: 'done', attempts, rewritten: files, skipped: tally.skipped, earlierRead: 0 }
    log(`[loader] pin format: ${files} stored records rewritten`)
  } catch (error) {
    const reason = error instanceof Stop ? error.reason : 'other'
    const unfit = error instanceof Stop ? error.unfit : undefined
    last = { state: 'failed', attempts, reason, rewritten: 0, skipped: tally.skipped, ...(unfit === undefined ? {} : { unfit }), earlierRead: 0 }
    log(`[loader] pin format: the rewrite of the stored records did not finish (${reason}, attempt ${attempts}); every record is as it was or is finished at the next start`)
    if (unfit !== undefined) log(`[loader] pin format: stored records that fit no form of this build, by kind: ${PIN_FORMAT_KINDS.flatMap((kind) => unfit[kind] === undefined ? [] : [`${kind} ${unfit[kind]}`]).join(', ')}; the run reads every record and writes none at each start until each is updated, installed again or removed, and every app loads meanwhile`)
    const marked = await writeMarker(options, { state: 'failed', attempts, files: 0, reason }).then(() => true, () => false)
    // The files this run staged go with it, unless the marker still says `committing`: then the next start finishes them.
    if (!committing || marked) await removeNexts(owned)
  }
}

/**
 * Rewrites every stored record that is still schema 1, once. Never throws: a failure is a log line, the state a report reads, and the marker, and the next start tries again. While it runs,
 * every write of a pin or a pending consent over its folders waits (`whenPinFormatSettled`).
 */
export function rewritePinFormat (options: PinFormatOptions): Promise<PinFormatReading> {
  const roots = [options.apps, ...(options.bundles === undefined ? [] : [options.bundles])].map((root) => resolve(root))
  const running: Promise<PinFormatReading> = run(options).catch(() => {}).then(() => {
    for (const root of roots) if (rewriting.get(root) === running) rewriting.delete(root)
    return pinFormatReading()
  })
  for (const root of roots) rewriting.set(root, running)
  return running
}
