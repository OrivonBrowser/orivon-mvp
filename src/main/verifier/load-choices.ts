// What the person chose for each site about where it loads from: one source of its records, and whether two sources are
// compared; and the names of the broad grants (../consent/broad-grants.ts) they confirmed it may keep when it loads from a
// server, each for the transport (https or http) they confirmed it over. Read synchronously, because the partition stamp (./partition-stamp.ts) cannot wait on a disk read.
// Built over a path, or over `null` for a private session, which keeps everything in memory and writes no file.
import { mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { writeFileAtomic } from '../../broker/adapters/atomic-write.js'
import { isRowId } from '../../protocols/resolution/load-order.js'
import type { TableSource } from '../../protocols/resolution/load-order.js'
import { HELD_TRANSPORTS } from '../../protocols/resolution/walk.js'
import type { HeldTransport } from '../../protocols/resolution/walk.js'
import type { HostLoadChoice, LoadChoice } from '../../protocols/verifier-host/protocol.js'
import { DebouncedWriter } from '../storage/debounced-writer.js'
import { isLoadableRow } from './installed-sources.js'

/** Whether a row is one of the registry's load order now, and not one Orivon turned off; until the registry is there, any row id the table can spell is. */
export const rowKnownIn = <T extends TableSource>(registry: { readonly entries: () => readonly T[], readonly revocationOf: (entry: T) => string | undefined } | undefined) => (row: string): boolean =>
  registry === undefined ? isRowId(row) : isLoadableRow(registry.entries(), registry.revocationOf, row)

/** The most origins remembered; past it the one written longest ago is forgotten. */
export const MAX_CHOICE_ORIGINS = 5000

/** The most confirmations remembered for one site, a grant confirmed over both transports counting twice; past it the one confirmed longest ago is forgotten, and asked about again. */
export const MAX_CONFIRMED_GRANTS = 256

/** The longest name of a grant kept; `grantKey` never makes a longer one. */
const MAX_GRANT_KEY = 1024

const FILE_VERSION = 1

const NO_GRANTS: readonly string[] = []

const NO_CHOICE: LoadChoice = { crossCheck: false }

/** `origin` is the site that changed, or null when many did. */
export type LoadChoiceListener = (origin: string | null) => void

interface Stored {
  from?: string
  crossCheck?: true
  /** `<transport> <grantKey>`, oldest first, each once; absent when none. */
  confirmedGrants?: string[]
}

const isGrantKey = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= MAX_GRANT_KEY

const isTransport = (value: unknown): value is HeldTransport => (HELD_TRANSPORTS as readonly unknown[]).includes(value)

const confirmationOf = (transport: HeldTransport, key: string): string => `${transport} ${key}`

/** The transport and the `grantKey` a stored confirmation names, or undefined when it is neither. */
function parseConfirmation (value: unknown): { transport: HeldTransport, key: string } | undefined {
  if (typeof value !== 'string') return undefined
  const space = value.indexOf(' ')
  const transport = value.slice(0, space)
  const key = value.slice(space + 1)
  return space > 0 && isTransport(transport) && isGrantKey(key) ? { transport, key } : undefined
}

/** The confirmations of a stored list worth keeping: each once, the newest up to the cap. */
const keptConfirmations = (value: unknown): string[] => Array.isArray(value) ? [...new Set(value.filter((each) => parseConfirmation(each) !== undefined) as string[])].slice(-MAX_CONFIRMED_GRANTS) : []

const hasChoice = (stored: Stored): boolean => stored.from !== undefined || stored.crossCheck === true

const isEmpty = (stored: Stored): boolean => !hasChoice(stored) && stored.confirmedGrants === undefined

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
  return { ...(choice.from !== undefined && { loadFrom: choice.from }), ...(choice.crossCheck && { crossCheck: true as const }), ...(choice.holdUnchecked !== undefined && { holdUnchecked: choice.holdUnchecked }), ...(choice.holdsSiteData === true && { holdsSiteData: true as const }) }
}

export class LoadChoicesStore {
  /** Insertion order is write order, so the first key is the one written longest ago. */
  private readonly sites = new Map<string, Stored>()
  private readonly listeners = new Set<LoadChoiceListener>()
  private readonly writer: DebouncedWriter | null
  private loaded = false

  /** `knownRow` says whether a row is one of the load order's now: the registry's data-gathering rows. Without it any row id the table can spell is. */
  constructor (private readonly filePath: string | null, private readonly knownRow: (row: string) => boolean = isRowId) {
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
    // A source the person removed since they chose it is no choice: the site follows their order again.
    return { ...(stored.from !== undefined && this.knownRow(stored.from) && { from: stored.from }), crossCheck: stored.crossCheck === true }
  }

  /** Loads the site from `row` rather than by the person's order; undefined goes back to the order. A row that is not one of the table's is refused. */
  setFrom (origin: string, row: string | undefined): boolean {
    if (!isOrigin(origin) || (row !== undefined && !this.knownRow(row))) return false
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

  /** The grants the person let the site keep when it loads from a server over `transport`, by `grantKey`, oldest first. A confirmation over https never covers a load over http. */
  confirmedGrants (origin: string, transport: HeldTransport): readonly string[] {
    this.load()
    const confirmed = this.sites.get(origin)?.confirmedGrants
    if (confirmed === undefined) return NO_GRANTS
    return confirmed.flatMap((each) => { const parsed = parseConfirmation(each); return parsed?.transport === transport ? [parsed.key] : [] })
  }

  /** Adds the keys to what the site may keep when it loads over `transport`. A listener is not told: where the site loads from did not change. */
  confirmGrants (origin: string, keys: readonly string[], transport: HeldTransport): void {
    if (!isOrigin(origin) || !isTransport(transport)) return
    this.load()
    const stored = this.sites.get(origin) ?? {}
    const known = stored.confirmedGrants ?? []
    const added = [...new Set(keys.filter(isGrantKey))].map((key) => confirmationOf(transport, key)).filter((confirmation) => !known.includes(confirmation))
    if (added.length === 0) return
    this.keep(origin, { ...stored, confirmedGrants: [...known, ...added].slice(-MAX_CONFIRMED_GRANTS) }, false)
  }

  /** Forgets the source and the cross-check chosen for one site, not the grants it confirmed: `forgetConfirmedGrants` is theirs. */
  forget (origin: string): void {
    this.load()
    const stored = this.sites.get(origin)
    if (stored === undefined || !hasChoice(stored)) return
    this.replace(origin, onlyGrants(stored))
    this.changed(origin)
  }

  forgetConfirmedGrants (origin: string): void {
    this.load()
    const stored = this.sites.get(origin)
    if (stored?.confirmedGrants === undefined) return
    this.replace(origin, withoutGrants(stored))
    this.writer?.schedule()
  }

  /** Forgets the confirmations, over every transport, of grants the site no longer holds: `held` is the `grantKey`s of the broad grants it holds now. A grant given again is then asked about again. */
  retainConfirmedGrants (origin: string, held: readonly string[]): void {
    this.load()
    const stored = this.sites.get(origin)
    if (stored?.confirmedGrants === undefined) return
    const kept = stored.confirmedGrants.filter((each) => held.includes(parseConfirmation(each)?.key ?? ''))
    if (kept.length === stored.confirmedGrants.length) return
    this.replace(origin, kept.length > 0 ? { ...stored, confirmedGrants: kept } : withoutGrants(stored))
    this.writer?.schedule()
  }

  /** Forgets everything remembered, for every site. */
  forgetAll (): void {
    this.load()
    if (this.sites.size === 0) return
    const choicesChanged = [...this.sites.values()].some(hasChoice)
    this.sites.clear()
    if (choicesChanged) this.changed(null)
    else this.writer?.schedule()
  }

  /** Returns the removal. */
  onChange (listener: LoadChoiceListener): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  async flush (): Promise<void> {
    await this.writer?.flush()
  }

  private keep (origin: string, stored: Stored, announce = true): void {
    // Re-inserted, so the map's order is the order of the last write.
    this.sites.delete(origin)
    if (!isEmpty(stored)) {
      this.sites.set(origin, stored)
      this.trim()
    }
    if (announce) this.changed(origin)
    else this.writer?.schedule()
  }

  /** Puts `stored` where the site's entry is, or takes the entry away when it holds nothing. */
  private replace (origin: string, stored: Stored): void {
    if (isEmpty(stored)) this.sites.delete(origin)
    else this.sites.set(origin, stored)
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
      const { from, crossCheck, confirmedGrants } = entry as { from?: unknown, crossCheck?: unknown, confirmedGrants?: unknown }
      const confirmations = keptConfirmations(confirmedGrants)
      const kept: Stored = { ...(isRowId(from) && { from }), ...(crossCheck === true && { crossCheck: true as const }), ...(confirmations.length > 0 && { confirmedGrants: confirmations }) }
      if (!isEmpty(kept)) this.sites.set(origin, kept)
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

function withoutFrom ({ crossCheck, confirmedGrants }: Stored): Stored {
  return { ...(crossCheck === true && { crossCheck }), ...(confirmedGrants !== undefined && { confirmedGrants }) }
}

function withoutCrossCheck ({ from, confirmedGrants }: Stored): Stored {
  return { ...(from !== undefined && { from }), ...(confirmedGrants !== undefined && { confirmedGrants }) }
}

function onlyGrants ({ confirmedGrants }: Stored): Stored {
  return confirmedGrants === undefined ? {} : { confirmedGrants }
}

function withoutGrants ({ from, crossCheck }: Stored): Stored {
  return { ...(from !== undefined && { from }), ...(crossCheck === true && { crossCheck }) }
}
