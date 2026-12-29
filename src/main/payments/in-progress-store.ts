// The payments in progress, kept in `<userData>/payments/in-progress.json`, written whole and atomically (a temporary file in the same
// folder, synced, then renamed) before the runner goes on, so the signed bytes of a leg are on disk before anything is sent. A private
// session gives no folder: it keeps nothing in memory either that a restart could resume. A record this version cannot read, or reads only in
// part (a member of it at any depth that it does not know), stays in the file as it was written through every save, with the keys of the file
// it does not know, and is never acted on: nothing the person might still owe is thrown away unseen. A file of a version or a shape this version
// does not read, a file past the size, and a file that writes a member twice are copied beside themselves and left where they are: the store is
// blocked, begins nothing and writes nothing, until the file is mended or the person sets it aside. Bytes that are no JSON at all are copied, the
// copy read back, and the store goes on with none. A file that cannot be read or copied is left as it is.
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { copyBeside } from '../integrations/stored-file.js'
import { dropKept, NO_KEPT } from '../integrations/kept-list.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import { carryPayment } from './carried-legs.js'
import type { LegCarry } from './carried-legs.js'
import { composeFile, readPayment, EMPTY_FILE, MAX_FILE_BYTES, readFile, readsBack } from './in-progress-model.js'
import type { StoredPayment } from './in-progress-model.js'
import { asideCopiesOf, copyVerified, findFile, isJson, keptWords, moveAsideKeeping, putBackWords } from './kept-file.js'
import type { SetAsideResult, StoreProblem } from './kept-file.js'

export const IN_PROGRESS_FILE = 'in-progress.json'
export const IN_PROGRESS_ASIDE_PREFIX = `${IN_PROGRESS_FILE}.unreadable-`

/** The words of a report when the file cannot be read or copied and is left as it is. */
export const IN_PROGRESS_BLOCKED_WORDS = 'Orivon could not read its file of payments in progress, or keep a copy of it, so it starts no payment and writes nothing over it.'
/** The words of a report when the file is one this version does not read: it is left as it is, with a copy beside it. */
export const IN_PROGRESS_FOREIGN_WORDS = 'Orivon\'s file of payments in progress is not one this version reads (a newer version may have written it), so it starts no payment, follows none and writes nothing over it. A copy is kept beside it. The Payments list can set it aside.'
/** The words of a report when the file has grown to the size it is read at and a write would pass it. */
export const IN_PROGRESS_FULL_WORDS = 'Orivon\'s file of payments in progress is as large as it is read at, so it starts no payment until some of what it holds can be taken out.'
/** The words of a report when a payment this version made would not be read back, so it was not written. */
export const IN_PROGRESS_UNREADABLE_WRITE_WORDS = 'A payment in progress holds something this version would not read back at the next start, so it was not written to the file of payments in progress.'
/** The words of a report when the file was bytes that are no JSON, a copy was kept and the store went on with none, or the person set the file aside. */
export const IN_PROGRESS_ASIDE_WORDS = `Orivon kept its file of payments in progress as a copy beside it and went on with none, so it follows and refunds nothing of what it held. No version reads the copy where it is: it can be mended by hand, or you can ${putBackWords('in-progress.json', 'the payments made since')}.`

export interface InProgressStoreOptions {
  /** `<userData>/payments`. Left out, nothing is read or written. */
  readonly dir?: string
  /** The executors a stored leg may name; a record naming another is unreadable. */
  readonly knownExecutors: ReadonlySet<string>
  /** The payment services of earlier versions that packets took over, from the build's own list. */
  readonly carries?: readonly LegCarry[]
  readonly now?: () => number
  readonly log?: (message: string) => void
  /** Told what a report is to say: that the file is left as it is, that it is full, and how many records it keeps as it has them. */
  readonly noteProblem?: (problem: StoreProblem) => void
}

export interface InProgressStore {
  /** What the file held when it was opened: the payments read, and whether the file was bytes that are no JSON, copied and then started again with none. */
  readonly loaded: { readonly payments: readonly StoredPayment[], readonly whole: boolean }
  /**
   * Replaces the file with `payments` and the records kept. False when it could not be written: the caller must not go on to send what it was about to. A payment that
   * the next start would not read back (`reads`) is written as it was last written, and a report is told once.
   */
  write: (payments: readonly StoredPayment[]) => boolean
  /** Whether `payment` is read back as it stands when the file is read at the next start. */
  reads: (payment: StoredPayment) => boolean
  /** How many records the file keeps as it has them because this version does not read them, or reads them only in part. */
  kept: () => number
  /** Takes the kept record `at` out of the file, `payments` being the ones now kept. False when there is none, or the file could not be written. */
  dismissKept: (at: number, payments: readonly StoredPayment[]) => boolean
  /** The ids the kept records say they have, in the order of the file, and undefined for one that says none: they tell the rows the person is shown apart. */
  keptNames: () => readonly (string | undefined)[]
  /** What each kept record is, in the order of the file: one this version cannot read (or reads in part), or a readable one that is kept only for want of room or for repeating an id. */
  keptKinds: () => readonly ('unread' | 'room')[]
  /** The name, in the folder of the file, of the copy kept for this file; undefined when none was made or the person has not set it aside. */
  asideName: () => string | undefined
  /** The names, in the folder of the file, of the copies kept beside it, read from the folder when asked. */
  aside: () => readonly string[]
  /** Why the file is left as it is, when it cannot be used; undefined otherwise. It is read again at the next start. */
  blocked: () => string | undefined
  /** Whether the file is blocked because it is a file this version does not read, which the person may set aside. */
  canSetAside: () => boolean
  /** The person's choice to move that file aside, keeping it under a name of its own, and go on with none. */
  setAside: () => SetAsideResult
}

/** The words of a report when a payment of an earlier version waits for a file it needs to be read. */
export const IN_PROGRESS_WAITING_WORDS = 'A payment an earlier version of Orivon began waits for a file of this profile that cannot be read, so it is kept as written and tried again at each start. Keep both files.'
/** The most a file a carry reads is read at: the size the earlier swaps file is read at. */
const MAX_BESIDE_BYTES = 2_097_152

export function openInProgressStore (options: InProgressStoreOptions): InProgressStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  const now = options.now ?? Date.now
  let loaded: InProgressStore['loaded'] = EMPTY_FILE
  let layout: KeptLayout = NO_KEPT
  let blocked: { readonly why: string, readonly foreign: boolean } | undefined
  let aside: string | undefined
  let carried = false

  const note = (summary: string, code: string, detail: string): void => { options.noteProblem?.({ summary, code, detail }) }
  const block = (why: string, code: string, foreign: boolean): void => {
    blocked = { why, foreign }
    log(`[payments] ${why}`)
    note(foreign ? IN_PROGRESS_FOREIGN_WORDS : IN_PROGRESS_BLOCKED_WORDS, code, why)
  }
  /** A record of an earlier version's payment, handed to the carry of its service; every carry has run before anything is written. */
  function carryOf (folder: string, waiting: Set<string>): ((value: unknown) => unknown) | undefined {
    const carries = options.carries ?? []
    if (carries.length === 0) return undefined
    const files = new Map<string, string | undefined>()
    const beside = (path: string): string | undefined => {
      if (!files.has(path)) {
        // The profile's folder holds the payments folder.
        const found = findFile(join(dirname(folder), path), MAX_BESIDE_BYTES, 'a file of an earlier version')
        files.set(path, found.kind === 'text' ? found.text : undefined)
      }
      return files.get(path)
    }
    return (value) => {
      const result = carryPayment(value, carries, beside, (payment) => readPayment(payment, options.knownExecutors) !== undefined, log)
      for (const path of result.waiting) waiting.add(path)
      return result.value
    }
  }
  const copies = (): string[] => asideCopiesOf(dir, IN_PROGRESS_ASIDE_PREFIX)
  const pathOf = (): string => join(dir ?? '', IN_PROGRESS_FILE)

  if (dir !== undefined) {
    const found = findFile(pathOf(), MAX_FILE_BYTES, 'the payments in progress file')
    // What is not known cannot be written over: a payment in it may hold signed bytes.
    if (found.kind === 'unusable' && found.code === 'unreadable') block(`${found.why}, so it is left as it is`, 'in-progress-unreadable', false)
    else if (found.kind === 'unusable') foreign('the payments in progress file is past the size it is read at, so it is left as it is')
    else if (found.kind === 'text') {
      const waiting = new Set<string>()
      const read = readFile(found.text, options.knownExecutors, carryOf(dir, waiting))
      if (read.whole && !isJson(found.text)) {
        try {
          aside = copyVerified(pathOf(), IN_PROGRESS_ASIDE_PREFIX, now())
          loaded = { payments: [], whole: true }
          log(`[payments] the payments in progress file is not JSON, and a copy of it is kept as ${aside}`)
          note(IN_PROGRESS_ASIDE_WORDS, 'in-progress-set-aside', aside)
        } catch (error) {
          block(`the payments in progress file is not JSON and no copy of it could be kept: ${(error as Error).message}`, 'in-progress-not-copied', false)
        }
      } else if (read.whole) {
        foreign('the payments in progress file is not one this version reads, so it is left as it is')
      } else {
        loaded = { payments: read.payments, whole: false }
        layout = read.layout
        carried = read.carried === true
        if (waiting.size > 0) note(IN_PROGRESS_WAITING_WORDS, 'in-progress-carry-waiting', [IN_PROGRESS_FILE, ...waiting].join(', '))
        if (layout.kept.length > 0) {
          log(`[payments] ${String(layout.kept.length)} records of the payments in progress file cannot be read by this version and are kept as the file has them`)
          note(keptWords('Orivon\'s file of payments in progress', layout.kept.length), 'kept-records', IN_PROGRESS_FILE)
        }
      }
    }
  }

  /** Each payment as the file last held it, and the ones a report was told of: a payment that would not be read back is written as it was, never as a state no version follows. */
  const lastWritten = new Map<string, StoredPayment>(loaded.payments.map((payment) => [payment.id, payment]))
  const told = new Set<string>()
  const reads = (payment: StoredPayment): boolean => readsBack(payment, options.knownExecutors)

  /** A file this version does not read stays where it is, with a copy beside it when one can be made, and the person may set it aside. */
  function foreign (why: string): void {
    try { copyBeside(pathOf(), IN_PROGRESS_ASIDE_PREFIX, String(now())) } catch (error) { log(`[payments] no copy of the payments in progress file could be kept: ${(error as Error).message}`) }
    block(why, 'in-progress-foreign', true)
  }

  /** Writes `payments` with the records `kept` holds, and takes the layout up only once the file is on disk. */
  function save (payments: readonly StoredPayment[], kept: KeptLayout): boolean {
    if (dir === undefined) return true
    if (blocked !== undefined) {
      log(`[payments] ${blocked.why}, so nothing is written over it`)
      note(blocked.foreign ? IN_PROGRESS_FOREIGN_WORDS : IN_PROGRESS_BLOCKED_WORDS, 'in-progress-blocked', blocked.why)
      return false
    }
    try {
      const held = payments.map((payment) => {
        if (reads(payment)) return payment
        if (!told.has(payment.id)) {
          told.add(payment.id)
          log('[payments] the state a payment is in would not be read back at the next start, so the file keeps it as it was last written')
          note(IN_PROGRESS_UNREADABLE_WRITE_WORDS, 'in-progress-unreadable-write', IN_PROGRESS_FILE)
        }
        return lastWritten.get(payment.id) ?? payment
      })
      const composed = composeFile(held, kept)
      if (Buffer.byteLength(composed.text) > MAX_FILE_BYTES) {
        log('[payments] the payments in progress file is as large as it is read at, so nothing more is written to it')
        note(IN_PROGRESS_FULL_WORDS, 'in-progress-full', `${String(Buffer.byteLength(composed.text))} bytes`)
        return false
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileAtomic(pathOf(), composed.text, 0o600)
      layout = composed.layout
      lastWritten.clear()
      for (const payment of held) lastWritten.set(payment.id, payment)
      return true
    } catch (error) {
      log(`[payments] the payments in progress could not be saved: ${(error as Error).message}`)
      return false
    }
  }

  // Written once, after every record was carried: a write that fails leaves the earlier file, which the next start carries again.
  if (carried) save(loaded.payments, layout)

  return {
    loaded,
    reads,
    write (payments) {
      // What the file repeats of a payment that is gone goes with it: a repeat left behind would be read as that payment at the next start.
      const gone = new Set(layout.order.filter((id) => !payments.some((payment) => payment.id === id)))
      return save(payments, gone.size === 0 ? layout : dropKept<StoredPayment>(layout, (repeat) => gone.has(repeat.id)).layout)
    },
    kept: () => layout.kept.length,
    keptNames: () => layout.kept.map((each) => each.name),
    keptKinds: () => layout.kept.map((each) => each.record === undefined || each.repeat === true ? 'unread' as const : 'room' as const),
    asideName: () => aside,
    aside: copies,
    dismissKept (at, payments) {
      if (layout.kept[at] === undefined) return false
      return save(payments, { ...layout, kept: layout.kept.filter((_, index) => index !== at) })
    },
    blocked: () => blocked?.why,
    canSetAside: () => blocked?.foreign === true,
    setAside () {
      if (dir === undefined || blocked?.foreign !== true) return { ok: false, reason: 'not-blocked' }
      const found = findFile(pathOf(), MAX_FILE_BYTES, 'the payments in progress file')
      if (found.kind === 'absent' || (found.kind === 'unusable' && found.code === 'unreadable')) return { ok: false, reason: 'not-moved' }
      // The file was mended since: it is read when this version starts again, and nothing is moved.
      if (found.kind === 'text' && !readFile(found.text, options.knownExecutors).whole) return { ok: false, reason: 'not-blocked' }
      try {
        aside = moveAsideKeeping(dir, IN_PROGRESS_FILE, IN_PROGRESS_ASIDE_PREFIX, copies(), now())
        blocked = undefined
        log(`[payments] the payments in progress file was set aside by the person and is kept as ${aside}`)
        note(IN_PROGRESS_ASIDE_WORDS, 'in-progress-set-aside', aside)
        return { ok: true, copy: aside }
      } catch (error) {
        log(`[payments] the payments in progress file could not be set aside: ${(error as Error).message}`)
        return { ok: false, reason: 'not-moved' }
      }
    }
  }
}
