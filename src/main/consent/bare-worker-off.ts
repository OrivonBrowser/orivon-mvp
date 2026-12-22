// The origins whose person turned off the program an app's listed publisher may run (`bare.worker`), kept in
// <userData>/bare-worker-off.json (memory only in a private session). A turned-off origin stays off across restarts, list
// refreshes and app updates, and only the person's own switch (`./bare-worker-consent.ts`'s `turnOn`) takes it back.
//
// The grant ledger's decline record is not used for this: an accepted first-visit question or an app update wipes it whole
// (`./install-consent-ask.ts`, `./update-outcomes.ts`), so a "no" kept there would quietly turn the program back on.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'

const FILE_VERSION = 1
/** A file holds at most this many origins, each at most this long: a damaged or tampered file cannot grow what main keeps in memory. */
const MAX_ORIGINS = 10_000
const MAX_ORIGIN_CHARS = 300

export interface BareWorkerOffStore {
  /** Whether the person turned the program off for this origin. */
  has (origin: string): boolean
  /** Records the person's switch; a failed write is said by `status()` and the record still holds for this run. */
  set (origin: string, off: boolean): void
  /** What the report shows: how many origins are off, and why the file could not be read or kept, when it could not. */
  status (): { readonly off: readonly string[], readonly lastError: string | null }
}

export class BareWorkerOff implements BareWorkerOffStore {
  private readonly off = new Set<string>()
  private lastError: string | null = null

  /** `filePath` null keeps the record in memory. A file that is missing is a profile that turned nothing off; one that cannot be read is said by `status()`, and nothing counts as off. */
  constructor (private readonly filePath: string | null) {
    if (filePath !== null) this.load(filePath)
  }

  has (origin: string): boolean {
    return this.off.has(origin)
  }

  set (origin: string, off: boolean): void {
    if (off === this.off.has(origin)) return
    if (off) this.off.add(origin)
    else this.off.delete(origin)
    this.persist()
  }

  status (): { readonly off: readonly string[], readonly lastError: string | null } {
    return { off: [...this.off].sort(), lastError: this.lastError }
  }

  private load (filePath: string): void {
    let text: string
    try {
      text = readFileSync(filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.lastError = `The list of programs turned off could not be read: ${errorText(error)}`
      return
    }
    try {
      const parsed: unknown = JSON.parse(text)
      const origins = typeof parsed === 'object' && parsed !== null && (parsed as Record<string, unknown>)['version'] === FILE_VERSION ? (parsed as Record<string, unknown>)['off'] : undefined
      if (!Array.isArray(origins)) throw new Error('it is not a list of origins')
      for (const origin of origins.slice(0, MAX_ORIGINS)) {
        if (typeof origin === 'string' && origin.length <= MAX_ORIGIN_CHARS) this.off.add(origin)
      }
    } catch (error) {
      this.lastError = `The list of programs turned off could not be read: ${errorText(error)}`
    }
  }

  private persist (): void {
    if (this.filePath === null) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileAtomic(this.filePath, JSON.stringify({ version: FILE_VERSION, off: [...this.off].sort() }))
      this.lastError = null
    } catch (error) {
      this.lastError = `The list of programs turned off could not be kept on disk: ${errorText(error)}`
      console.error('[consent] could not save which programs the person turned off:', error)
    }
  }
}

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
