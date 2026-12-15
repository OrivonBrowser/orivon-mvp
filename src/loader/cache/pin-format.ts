// The one-time rewrite of every stored pin and pending consent from schema 1 to schema 2, all or none, and what a report says of it.
//
// The files are the apps' (`<apps>/<origin hash>/pin.json` and `pending.json`) and the integrations' bundle store's (`<bundles>/<origin hash>/pin.json`
// and, for each earlier tree a record still names, `<bundles>/<origin hash>/kept/<digest>/pin.json`); the marker, `<apps>/pin-format.json`, says where the
// rewrite stands. Stage: each schema 1 file is translated and written beside itself as `<file>.next`, then read back with the schema 2 reader. Any failure
// removes every `.next` of the run and leaves every file as it was. Commit: the marker says `committing`, then each `.next` is renamed over its file
// (one atomic rename each), then the marker says `done` and the run is never made again. A crash while staging leaves `.next` files that the next start
// removes; a crash while committing is finished by the next start, which renames what is left. Readers take both schemas throughout, so an app loads
// whatever the state is. Nothing here reads the network.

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

/** `idle`: no rewrite has run in this process. `running`, `done`; `failed`: the last run did not finish, and the next start tries again. */
export type PinFormatState = 'idle' | 'running' | 'done' | 'failed'

/** What a report says of the rewrite: counts and closed words. `rewritten`: the files rewritten in this process; `earlierRead`: the files read in the earlier form in this process. */
export interface PinFormatReading {
  readonly state: PinFormatState
  readonly attempts: number
  readonly reason?: PinFormatReason
  readonly rewritten: number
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

let last: PinFormatReading = { state: 'idle', attempts: 0, rewritten: 0, earlierRead: 0 }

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

interface Slot {
  readonly path: string
  readonly kind: PinRecordKind
  readonly present: boolean
  /** A `.next` sits beside it. */
  readonly next: boolean
}

/** The record files of one folder, and whether a `.next` sits beside each. */
async function slotsIn (folder: string): Promise<readonly Slot[]> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch {
    return []
  }
  return RECORDS.flatMap(({ name, kind }) => names.includes(name) || names.includes(name + NEXT) ? [{ path: join(folder, name), kind, present: names.includes(name), next: names.includes(name + NEXT) }] : [])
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
  const folders = [...await directoriesIn(options.apps)]
  if (options.bundles !== undefined) {
    for (const folder of await directoriesIn(options.bundles)) folders.push(folder, ...await directoriesIn(join(folder, 'kept')))
  }
  const slots: Slot[] = []
  for (const folder of folders) slots.push(...await slotsIn(folder))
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
  constructor (readonly reason: PinFormatReason) {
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

interface Staged {
  readonly slot: Slot
  readonly from: string
}

/** Translates every schema 1 file and writes its `.next`, each read back; every `.next` is removed and a Stop thrown at the first failure. */
async function stage (options: PinFormatOptions, slots: readonly Slot[]): Promise<{ readonly staged: readonly Staged[], readonly skipped: number }> {
  const staged: Staged[] = []
  let skipped = 0
  const written: Slot[] = []
  try {
    for (const slot of slots) {
      if (!slot.present) continue
      const from = await readIf(slot.path)
      if (from === undefined) continue
      const verdict = translate(slot.kind, from)
      if (verdict.kind === 'current') continue
      if (verdict.kind === 'skipped') { skipped += 1; continue }
      if (verdict.kind === 'unfit') throw new Stop('unfit')
      try {
        written.push(slot)
        await writeDurably(slot.path + NEXT, verdict.text)
      } catch {
        throw new Stop('unwritable')
      }
      const back = await readIf(slot.path + NEXT)
      if (back !== verdict.text || !readsAsSchema2(slot.kind, back, verdict.content)) throw new Stop('unwritable')
      staged.push({ slot, from })
    }
    await options.afterStaging?.()
    // Nothing wrote to a file since it was read, or it is gone with its app: a write that began before the rewrite did is the one thing the wait on writes cannot hold back.
    for (const { slot, from } of staged) {
      const now = await readIf(slot.path)
      if (now !== undefined && now !== from) throw new Stop('changed')
    }
  } catch (error) {
    await removeNexts(written)
    throw error
  }
  return { staged, skipped }
}

/** Renames each `.next` over its file; a folder that was removed meanwhile (its app was deleted) has nothing left to rename. Returns how many were renamed. */
async function commit (slots: readonly Slot[]): Promise<number> {
  let renamed = 0
  for (const slot of slots) {
    const text = await readIf(slot.path + NEXT)
    if (text === undefined) continue
    if (!readsAsSchema2(slot.kind, text)) {
      await rm(slot.path + NEXT, { force: true })
      continue
    }
    try {
      await renameOver(slot.path + NEXT, slot.path)
      renamed += 1
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw new Stop('commit')
    }
  }
  return renamed
}

async function run (options: PinFormatOptions): Promise<void> {
  const log = options.log ?? ((line: string) => { console.warn(line) })
  const marker = await readMarker(options.apps)
  if (marker?.state === 'done') {
    last = { ...last, state: 'done', attempts: marker.attempts, rewritten: 0 }
    return
  }
  const attempts = (marker?.attempts ?? 0) + 1
  last = { state: 'running', attempts, rewritten: 0, earlierRead: 0 }
  try {
    const slots = await slotsOf(options)
    let files = marker?.state === 'committing' ? marker.files : 0
    if (marker?.state === 'committing') {
      await commit(slots.filter((slot) => slot.next))
    } else {
      await removeNexts(slots.filter((slot) => slot.next))
      const { staged, skipped } = await stage(options, slots)
      files = staged.length
      if (skipped > 0) log(`[loader] pin format: ${skipped} stored records are none this build reads and stay as they are`)
      await writeMarker(options, { state: 'committing', attempts, files })
      await commit(staged.map(({ slot }) => ({ ...slot, next: true })))
    }
    await writeMarker(options, { state: 'done', attempts, files })
    last = { state: 'done', attempts, rewritten: files, earlierRead: 0 }
    log(`[loader] pin format: ${files} stored records rewritten`)
  } catch (error) {
    const reason = error instanceof Stop ? error.reason : 'other'
    last = { state: 'failed', attempts, reason, rewritten: 0, earlierRead: 0 }
    log(`[loader] pin format: the rewrite of the stored records did not finish (${reason}, attempt ${attempts}); every record is as it was or is finished at the next start`)
    await writeMarker(options, { state: 'failed', attempts, files: 0, reason }).catch(() => {})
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
