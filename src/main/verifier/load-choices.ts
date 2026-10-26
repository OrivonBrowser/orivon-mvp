// What the person chose for each site about where it loads from: one source of its records, and whether two sources are
// compared. Read synchronously, because the partition stamp (./partition-stamp.ts) cannot wait on a disk read.
// Built over a path, or over `null` for a private session, which keeps every choice in memory and writes no file.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { BUILTIN_ROW_IDS } from '../../protocols/resolution/load-order.js'
import type { HostLoadChoice, LoadChoice } from '../../protocols/verifier-host/protocol.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'

/** The most origins remembered; past it the one written longest ago is forgotten. */
export const MAX_CHOICE_ORIGINS = 5000

const FILE_VERSION = 1

const NO_CHOICE: LoadChoice = { crossCheck: false }

/** `origin` is the site that changed, or null when many did. */
export type LoadChoiceListener = (origin: string | null) => void

interface Stored {
  from?: string
  crossCheck?: true
}

const isRow = (value: unknown): value is string => typeof value === 'string' && (BUILTIN_ROW_IDS as readonly string[]).includes(value)

/** Whether `value` is the origin of an http(s) page exactly as the browser spells one. */
function isOrigin (value: string): boolean {
  try {
    const parsed = new URL(value)
    return (parsed.protocol === 'https:' || parsed.protocol === 'http:') && parsed.origin === value
  } catch {
    return false
  }
}

/** What a request to the verifier host says of `choice`: nothing for a site with none. */
export function hostFieldsOf (choice: LoadChoice): HostLoadChoice {
  return { ...(choice.from !== undefined && { loadFrom: choice.from }), ...(choice.crossCheck && { crossCheck: true as const }) }
}

export class LoadChoicesStore {
  /** Insertion order is write order, so the first key is the one written longest ago. */
  private readonly sites = new Map<string, Stored>()
  private readonly listeners = new Set<LoadChoiceListener>()
  private readonly writer: DebouncedWriter | null
  private loaded = false

  constructor (private readonly filePath: string | null) {
    this.writer = filePath === null ? null : new DebouncedWriter(async () => { this.writeNow() })
  }

  get persistent (): boolean {
    return this.filePath !== null
  }

  /** The choice for a site; `{ crossCheck: false }` when it has none. */
  get (origin: string): LoadChoice {
    this.load()
    const stored = this.sites.get(origin)
    if (stored === undefined) return NO_CHOICE
    return { ...(stored.from !== undefined && { from: stored.from }), crossCheck: stored.crossCheck === true }
  }

  /** Loads the site from `row` rather than by the person's order; undefined goes back to the order. A row that is not one of the table's is refused. */
  setFrom (origin: string, row: string | undefined): boolean {
    if (!isOrigin(origin) || (row !== undefined && !isRow(row))) return false
    this.load()
    const stored = this.sites.get(origin) ?? {}
    if (stored.from === row) return true
    this.keep(origin, row === undefined ? withoutFrom(stored) : { ...stored, from: row })
    return true
  }

  /** Compares two sources for the site, or stops. */
  setCrossCheck (origin: string, on: boolean): boolean {
    if (!isOrigin(origin)) return false
    this.load()
    const stored = this.sites.get(origin) ?? {}
    if ((stored.crossCheck === true) === on) return true
    this.keep(origin, on ? { ...stored, crossCheck: true } : withoutCrossCheck(stored))
    return true
  }

  /** Forgets everything chosen for one site. */
  forget (origin: string): void {
    this.load()
    if (this.sites.delete(origin)) this.changed(origin)
  }

  forgetAll (): void {
    this.load()
    if (this.sites.size === 0) return
    this.sites.clear()
    this.changed(null)
  }

  /** Returns the removal. */
  onChange (listener: LoadChoiceListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async flush (): Promise<void> {
    await this.writer?.flush()
  }

  private keep (origin: string, stored: Stored): void {
    // Re-inserted, so the map's order is the order of the last write.
    this.sites.delete(origin)
    if (stored.from !== undefined || stored.crossCheck === true) {
      this.sites.set(origin, stored)
      this.trim()
    }
    this.changed(origin)
  }

  /** Reads the file on first use. A file that is missing, corrupt or of another version starts the store empty, and an entry this build would not itself have written is dropped: the file is the person's to edit. */
  private load (): void {
    if (this.loaded) return
    this.loaded = true
    if (this.filePath === null) return
    let parsed: unknown
    try {
      parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') console.warn('[orivon] site load choices unreadable, starting with none:', error)
      return
    }
    if (typeof parsed !== 'object' || parsed === null || (parsed as { version?: unknown }).version !== FILE_VERSION) return
    const stored = (parsed as { sites?: unknown }).sites
    if (typeof stored !== 'object' || stored === null || Array.isArray(stored)) return
    for (const [origin, entry] of Object.entries(stored)) {
      if (!isOrigin(origin) || typeof entry !== 'object' || entry === null || Array.isArray(entry)) continue
      const { from, crossCheck } = entry as { from?: unknown, crossCheck?: unknown }
      const kept: Stored = { ...(isRow(from) && { from }), ...(crossCheck === true && { crossCheck: true as const }) }
      if (kept.from !== undefined || kept.crossCheck === true) this.sites.set(origin, kept)
    }
    this.trim()
  }

  private trim (): void {
    for (const origin of this.sites.keys()) {
      if (this.sites.size <= MAX_CHOICE_ORIGINS) break
      this.sites.delete(origin)
    }
  }

  private changed (origin: string | null): void {
    this.writer?.schedule()
    for (const listener of [...this.listeners]) listener(origin)
  }

  private writeNow (): void {
    if (this.filePath === null) return
    try {
      mkdirSync(dirname(this.filePath), { recursive: true })
      writeFileAtomic(this.filePath, JSON.stringify({ version: FILE_VERSION, sites: Object.fromEntries(this.sites) }, null, 2))
    } catch (error) {
      console.error('[orivon] failed to persist site load choices:', error)
      throw error
    }
  }
}

function withoutFrom ({ crossCheck }: Stored): Stored {
  return crossCheck === true ? { crossCheck } : {}
}

function withoutCrossCheck ({ from }: Stored): Stored {
  return from === undefined ? {} : { from }
}
