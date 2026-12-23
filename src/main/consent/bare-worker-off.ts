// The origins whose person turned off the program an app's listed publisher may run (`bare.worker`), kept in
// <userData>/bare-worker-off.json. A turned-off origin stays off across restarts, list
// refreshes and app updates, and only the person's own switch (`./bare-worker-consent.ts`'s `turnOn`) takes it back.
//
// The grant ledger's decline record is not used for this: an accepted first-visit question or an app update wipes it whole
// (`./install-consent-ask.ts`, `./update-outcomes.ts`), so a "no" kept there would quietly turn the program back on.
//
// A file that cannot be read whole says nothing of whom it held, so from then on every origin counts as off until the person
// turns it on: the program is native code, and starting one the person had turned off is the worse mistake. The file keeps
// that (`lost`, with the origins turned on since), so a later start does not take the shorter list for the whole one.
//
// A private session has no file. Every origin is off there until the person turns it on, which it forgets when it ends: the
// program can leave files on the computer that no private session deletes, and the profile's own list names sites visited.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'

const FILE_VERSION = 1
/** A file holds at most this many origins, each at most this long: a damaged or tampered file cannot grow what main keeps in memory. */
const MAX_ORIGINS = 10_000
const MAX_ORIGIN_CHARS = 300
/** What `status()` says once a lost record has been written over by a newer one. */
const LOST = 'An earlier list of programs turned off could not be read, so each is off until it is turned on'

/** Why an origin is off: the person turned it off, the record of whom they turned off was lost, or this is a private session. */
export type BareWorkerOffReason = 'person' | 'lost' | 'private'

export interface BareWorkerOffStore {
  /** Why the program is off for this origin; undefined when it is not. */
  why (origin: string): BareWorkerOffReason | undefined
  /** Records the person's switch; a failed write is said by `status()` and the record still holds for this run. */
  set (origin: string, off: boolean): void
  /** What the report shows: how many origins are off, and why the file could not be read or kept, when it could not. */
  status (): { readonly off: readonly string[], readonly lastError: string | null }
}

export class BareWorkerOff implements BareWorkerOffStore {
  private readonly off = new Set<string>()
  /** Why an origin the person said nothing of is off; undefined while it is not. */
  private unsaid: 'lost' | 'private' | undefined
  /** The origins the person turned on while those they said nothing of are off. */
  private readonly on = new Set<string>()
  private lastError: string | null = null

  /** `filePath` null is a private session's: nothing is kept, and every origin is off until it is turned on. A file that is missing is a profile that turned nothing off; one that cannot be read is said by `status()`, and every origin counts as off until it is turned on. */
  constructor (private readonly filePath: string | null) {
    if (filePath === null) this.unsaid = 'private'
    else this.load(filePath)
  }

  why (origin: string): BareWorkerOffReason | undefined {
    if (this.off.has(origin)) return 'person'
    return this.on.has(origin) ? undefined : this.unsaid
  }

  set (origin: string, off: boolean): void {
    if (off ? this.off.has(origin) : this.why(origin) === undefined) return
    if (off) {
      this.off.add(origin)
      this.on.delete(origin)
    } else {
      this.off.delete(origin)
      if (this.unsaid !== undefined) this.on.add(origin)
    }
    this.persist()
  }

  status (): { readonly off: readonly string[], readonly lastError: string | null } {
    return { off: [...this.off].sort(), lastError: this.lastError ?? (this.unsaid === 'lost' ? LOST : null) }
  }

  private load (filePath: string): void {
    let text: string
    try {
      text = readFileSync(filePath, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') this.lose(errorText(error))
      return
    }
    try {
      const parsed: unknown = JSON.parse(text)
      const file = typeof parsed === 'object' && parsed !== null && (parsed as Record<string, unknown>)['version'] === FILE_VERSION ? parsed as Record<string, unknown> : {}
      if (!Array.isArray(file['off'])) throw new Error('it is not a list of origins')
      const whole = this.take(file['off'], this.off)
      if (!whole) this.lose('some of its origins are not ones this browser wrote')
      if (file['lost'] === undefined) return
      this.unsaid = 'lost'
      if (Array.isArray(file['on'])) this.take(file['on'], this.on)
    } catch (error) {
      this.lose(errorText(error))
    }
  }

  /** Adds the origins of `listed` to `into`; false when one of them, or how many there are, is nothing this browser wrote. */
  private take (listed: readonly unknown[], into: Set<string>): boolean {
    const origins = listed.slice(0, MAX_ORIGINS).filter((origin): origin is string => typeof origin === 'string' && origin.length <= MAX_ORIGIN_CHARS)
    for (const origin of origins) into.add(origin)
    return origins.length === listed.length
  }

  private lose (why: string): void {
    this.unsaid = 'lost'
    this.lastError = `The list of programs turned off could not be read, so each is off until it is turned on: ${why}`
  }

  private persist (): void {
    if (this.filePath === null) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileAtomic(this.filePath, JSON.stringify({ version: FILE_VERSION, off: [...this.off].sort(), ...(this.unsaid === 'lost' ? { lost: true, on: [...this.on].sort() } : {}) }))
      this.lastError = null
    } catch (error) {
      this.lastError = `The list of programs turned off could not be kept on disk: ${errorText(error)}`
      console.error('[consent] could not save which programs the person turned off:', error)
    }
  }
}

const errorText = (error: unknown): string => error instanceof Error ? error.message : String(error)
