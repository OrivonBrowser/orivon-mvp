// The payments in progress, kept in `<userData>/payments/in-progress.json`, written whole and atomically (a temporary file in the same
// folder, synced, then renamed) before the runner goes on, so the signed bytes of a leg are on disk before anything is sent. A private
// session gives no folder: it keeps nothing in memory either that a restart could resume. A record this version cannot read, or reads only in
// part (a member of it at any depth that it does not know), stays in the file as it was written through every save, with the keys of the file
// it does not know, and is never acted on: nothing the person might still owe is thrown away unseen. A file this version cannot read as a
// whole is set aside, and a file it can neither read nor set aside is left as it is and never written over.
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { dropKept, NO_KEPT } from '../integrations/kept-list.js'
import type { KeptLayout } from '../integrations/kept-list.js'
import { composeFile, EMPTY_FILE, MAX_FILE_BYTES, readFile } from './in-progress-model.js'
import type { StoredPayment } from './in-progress-model.js'
import { keptWords, moveAside, withoutBom } from './kept-file.js'
import type { StoreProblem } from './kept-file.js'

export const IN_PROGRESS_FILE = 'in-progress.json'
export const IN_PROGRESS_ASIDE_PREFIX = `${IN_PROGRESS_FILE}.unreadable-`

/** The words of a report when the file is left as it is. */
export const IN_PROGRESS_BLOCKED_WORDS = 'Orivon could not read or set aside its file of payments in progress, so it starts no payment and writes nothing over it.'
/** The words of a report when the file has grown to the size it is read at and a write would pass it. */
export const IN_PROGRESS_FULL_WORDS = 'Orivon\'s file of payments in progress is as large as it is read at, so it starts no payment until some of what it holds can be taken out.'
/** The words of a report when the file was set aside as a whole: the payments in it are not followed or refunded by this version, and the copy is kept. */
export const IN_PROGRESS_ASIDE_WORDS = 'Orivon could not read its file of payments in progress as a whole, so it kept the file as a copy beside it and went on with none. A payment or a refund that was only in the copy is not followed by this version: keep the copy.'

export interface InProgressStoreOptions {
  /** `<userData>/payments`. Left out, nothing is read or written. */
  readonly dir?: string
  /** The executors a stored leg may name; a record naming another is unreadable. */
  readonly knownExecutors: ReadonlySet<string>
  readonly now?: () => number
  readonly log?: (message: string) => void
  /** Told what a report is to say: that the file is left as it is, that it is full, and how many records it keeps as it has them. */
  readonly noteProblem?: (problem: StoreProblem) => void
}

export interface InProgressStore {
  /** What the file held when it was opened: the payments read, and whether the file was set aside as a whole. */
  readonly loaded: { readonly payments: readonly StoredPayment[], readonly whole: boolean }
  /** Replaces the file with `payments` and the records kept. False when it could not be written: the caller must not go on to send what it was about to. */
  write: (payments: readonly StoredPayment[]) => boolean
  /** How many records the file keeps as it has them because this version does not read them, or reads them only in part. */
  kept: () => number
  /** Takes the kept record `at` out of the file, `payments` being the ones now kept. False when there is none, or the file could not be written. */
  dismissKept: (at: number, payments: readonly StoredPayment[]) => boolean
  /** The ids the kept records say they have, in the order of the file, and undefined for one that says none: they tell the rows the person is shown apart. */
  keptNames: () => readonly (string | undefined)[]
  /** The name, in the folder of the file, of the copy it was set aside as at this start; undefined when it was not. */
  asideName: () => string | undefined
  /** Why the file is left as it is, when it could be neither read nor set aside; undefined otherwise. It is read again at the next start. */
  blocked: () => string | undefined
}

export function openInProgressStore (options: InProgressStoreOptions): InProgressStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  const now = options.now ?? Date.now
  let loaded: InProgressStore['loaded'] = EMPTY_FILE
  let layout: KeptLayout = NO_KEPT
  let blocked: string | undefined
  let aside: string | undefined

  const note = (summary: string, code: string, detail: string): void => { options.noteProblem?.({ summary, code, detail }) }
  const block = (why: string, code: string): void => {
    blocked = why
    log(`[payments] ${why}`)
    note(IN_PROGRESS_BLOCKED_WORDS, code, why)
  }

  if (dir !== undefined) {
    const path = join(dir, IN_PROGRESS_FILE)
    let text: string | undefined
    let oversized = false
    try {
      // A file past the cap is never read into memory: it is set aside whole, as an unreadable one is.
      oversized = statSync(path).size > MAX_FILE_BYTES
      if (!oversized) text = withoutBom(readFileSync(path, 'utf8'))
    } catch (error) {
      // What is not known cannot be written over: a payment in it may hold signed bytes.
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') block(`the payments in progress could not be read: ${(error as Error).message}`, 'in-progress-unreadable')
    }
    if (blocked === undefined && (oversized || text !== undefined)) {
      const read = text === undefined ? { ...EMPTY_FILE, whole: true } : readFile(text, options.knownExecutors)
      if (read.whole) {
        loaded = { payments: [], whole: true }
        try {
          aside = moveAside(dir, IN_PROGRESS_FILE, IN_PROGRESS_ASIDE_PREFIX, now())
          log(`[payments] the payments in progress file was not one this version wrote, and was kept as ${aside}`)
          note(IN_PROGRESS_ASIDE_WORDS, 'in-progress-set-aside', aside)
        } catch (error) {
          block(`the payments in progress file could not be set aside: ${(error as Error).message}`, 'in-progress-not-set-aside')
        }
      } else {
        loaded = { payments: read.payments, whole: false }
        layout = read.layout
        if (layout.kept.length > 0) {
          log(`[payments] ${String(layout.kept.length)} records of the payments in progress file cannot be read by this version and are kept as the file has them`)
          note(keptWords('Orivon\'s file of payments in progress', layout.kept.length), 'kept-records', IN_PROGRESS_FILE)
        }
      }
    }
  }

  /** Writes `payments` with the records `kept` holds, and takes the layout up only once the file is on disk. */
  function save (payments: readonly StoredPayment[], kept: KeptLayout): boolean {
    if (dir === undefined) return true
    if (blocked !== undefined) {
      log(`[payments] ${blocked}, so nothing is written over it`)
      note(IN_PROGRESS_BLOCKED_WORDS, 'in-progress-blocked', blocked)
      return false
    }
    try {
      const composed = composeFile(payments, kept)
      if (Buffer.byteLength(composed.text) > MAX_FILE_BYTES) {
        log('[payments] the payments in progress file is as large as it is read at, so nothing more is written to it')
        note(IN_PROGRESS_FULL_WORDS, 'in-progress-full', `${String(Buffer.byteLength(composed.text))} bytes`)
        return false
      }
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      writeFileAtomic(join(dir, IN_PROGRESS_FILE), composed.text, 0o600)
      layout = composed.layout
      return true
    } catch (error) {
      log(`[payments] the payments in progress could not be saved: ${(error as Error).message}`)
      return false
    }
  }

  return {
    loaded,
    write (payments) {
      // What the file repeats of a payment that is gone goes with it: a repeat left behind would be read as that payment at the next start.
      const gone = new Set(layout.order.filter((id) => !payments.some((payment) => payment.id === id)))
      return save(payments, gone.size === 0 ? layout : dropKept<StoredPayment>(layout, (repeat) => gone.has(repeat.id)).layout)
    },
    kept: () => layout.kept.length,
    keptNames: () => layout.kept.map((each) => each.name),
    asideName: () => aside,
    dismissKept (at, payments) {
      if (layout.kept[at] === undefined) return false
      return save(payments, { ...layout, kept: layout.kept.filter((_, index) => index !== at) })
    },
    blocked: () => blocked
  }
}
