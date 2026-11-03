// The payments in progress, kept in `<userData>/payments/in-progress.json`, written whole and atomically (a temporary file in the same
// folder, synced, then renamed) before the runner goes on, so the signed bytes of a leg are on disk before anything is sent. A private
// session gives no folder: it keeps nothing in memory either that a restart could resume. A file this version cannot read is set aside
// whole and a record it cannot read stays in the file as text, so nothing the person might still owe is thrown away unseen.
import { mkdirSync, readFileSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { EMPTY_FILE, MAX_FILE_BYTES, fileText, readFile } from './in-progress-model.js'
import type { ReadFile, StoredPayment } from './in-progress-model.js'

export const IN_PROGRESS_FILE = 'in-progress.json'
export const IN_PROGRESS_ASIDE_PREFIX = `${IN_PROGRESS_FILE}.unreadable-`

export interface InProgressStoreOptions {
  /** `<userData>/payments`. Left out, nothing is read or written. */
  readonly dir?: string
  /** The executors a stored leg may name; a record naming another is unreadable. */
  readonly knownExecutors: ReadonlySet<string>
  readonly now?: () => number
  readonly log?: (message: string) => void
}

export interface InProgressStore {
  /** What the file held when it was opened. */
  readonly loaded: ReadFile
  /** Replaces the file with `payments` and the records kept as text. False when it could not be written: the caller must not go on to send what it was about to. */
  write: (payments: readonly StoredPayment[], unreadable: readonly string[]) => boolean
}

export function openInProgressStore (options: InProgressStoreOptions): InProgressStore {
  const log = options.log ?? ((message: string) => { console.warn(message) })
  const { dir } = options
  const now = options.now ?? Date.now
  let loaded: ReadFile = EMPTY_FILE
  if (dir !== undefined) {
    const path = join(dir, IN_PROGRESS_FILE)
    let text: string | undefined
    let oversized = false
    try {
      // A file past the cap is never read into memory: it is set aside whole, as an unreadable one is.
      oversized = statSync(path).size > MAX_FILE_BYTES
      if (!oversized) text = readFileSync(path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') log(`[payments] the payments in progress could not be read: ${(error as Error).message}`)
    }
    if (oversized || text !== undefined) {
      loaded = text === undefined ? { ...EMPTY_FILE, whole: true } : readFile(text, options.knownExecutors)
      if (loaded.whole) {
        const aside = `${IN_PROGRESS_ASIDE_PREFIX}${String(now())}`
        try {
          renameSync(path, join(dir, aside))
          log(`[payments] the payments in progress file was not one this version wrote, and was kept as ${aside}`)
        } catch (error) {
          log(`[payments] the payments in progress file could not be set aside: ${(error as Error).message}`)
        }
      }
    }
  }
  return {
    loaded,
    write (payments, unreadable) {
      if (dir === undefined) return true
      try {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
        writeFileAtomic(join(dir, IN_PROGRESS_FILE), fileText(payments, unreadable), 0o600)
        return true
      } catch (error) {
        log(`[payments] the payments in progress could not be saved: ${(error as Error).message}`)
        return false
      }
    }
  }
}
