// What the person's browser records of every call to a model: who asked, which connection answered, which model, where the request went,
// how many tokens and how it ended. It never records content, a key or a path of an address, so a field of an entry is a short word or a
// number and an entry cannot grow into a transcript. Bounded in size and in age; kept per profile, and nothing at all in a private session.
import { parsePrincipal } from '../../../broker/policy/principal.js'
import type { FailureKind } from './failure-kinds.js'
import { FAILURE_KINDS } from './failure-kinds.js'
import type { StopReason } from './model-types.js'

/** The most entries kept; the oldest go first. */
export const MAX_LEDGER_ENTRIES = 1000
const DAY_MS = 24 * 60 * 60 * 1000
/** An entry is dropped after this long, or sooner when the person's history is kept for less. */
export const MAX_LEDGER_AGE_MS = 30 * DAY_MS

/** How long calls are kept when the history is kept `retentionDays` days (the setting's own words, `forever` among them): the thirty days, or the history's own span when that is shorter. */
export function ledgerAgeBound (retentionDays: string): number {
  const days = Number(retentionDays)
  return Number.isFinite(days) && days > 0 ? Math.min(MAX_LEDGER_AGE_MS, days * DAY_MS) : MAX_LEDGER_AGE_MS
}
/** The longest any text field of an entry may be. */
export const MAX_LEDGER_FIELD = 200
const MAX_TOKENS = 1_000_000_000

/** How a call ended: the stop of the answer, a failure kind, or a request refused before it was sent. */
export type LedgerOutcome = StopReason | FailureKind | 'invalid'
const STOPS: readonly string[] = ['end', 'tool', 'length', 'refused', 'cancelled']
const OUTCOMES: ReadonlySet<string> = new Set([...STOPS, ...FAILURE_KINDS, 'invalid'])

/** What an entry names as its model when the call asked for one the connection does not list: the id asked for is never kept, because a caller chooses it. */
export const UNLISTED_MODEL = 'unlisted'
/** What an entry names as its model when the call asked for none and the connection lists none. */
export const NO_MODEL = 'none'

export interface LedgerEntry {
  /** When the call began (milliseconds since the epoch). */
  readonly at: number
  /** Whom the call served: a site's origin or the browser's own caller. */
  readonly caller: string
  /** The id of the connection that answered. */
  readonly provider: string
  /** The id of a model the connection lists (the one the call asked for, else its first), or `UNLISTED_MODEL` or `NO_MODEL`. */
  readonly model: string
  /** The origin the request went to, without path or query. */
  readonly destination: string
  readonly inputTokens: number
  readonly outputTokens: number
  readonly outcome: LedgerOutcome
  /** How many turns of its own thinking the call gave back to the model (`thinking-store.ts`); absent when none. A number, never the thinking, so a failed call can be told from one that carried it. */
  readonly thinkingGiven?: number
}

/** Where entries are kept between runs. Absent, they live as long as the process. */
export interface LedgerStorage {
  load (): unknown
  save (entries: readonly LedgerEntry[]): void
}

/** What the calls of one connection used: how many, and the tokens in and out. */
export interface CallUsage {
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
}

export interface CallLedger {
  record (entry: LedgerEntry): void
  /** The entries within the age bound, oldest first. */
  entries (): readonly LedgerEntry[]
  /** Forgets every entry (the person cleared it, or the connection it served was removed). */
  clear (): void
  /** Forgets the entries of one connection. */
  forget (provider: string): void
  /** Forgets the calls that began from `from` to `to`, both included: what the person's history forgets for the same span (pass infinities for all of it). */
  forgetBetween (from: number, to: number): void
  /** Forgets the calls of the site at `origin`: those it made, and those of the integrations it offers. */
  forgetSite (origin: string): void
  /** The age bound the options give has changed: forgets what it now leaves out, saves, and tells the listeners when it forgot anything. */
  retentionChanged (): void
  /** Told after every change to the record. Returns the removal. */
  onChange (listener: () => void): () => void
}

export interface CallLedgerOptions {
  readonly now: () => number
  /** How long a call is kept, read at each trim; `MAX_LEDGER_AGE_MS` when absent. The person's history retention gives it. */
  readonly maxAgeMs?: () => number
  readonly storage?: LedgerStorage
  /** A private session records nothing. */
  readonly privateSession?: boolean
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value.length > 0 ? value.slice(0, MAX_LEDGER_FIELD) : undefined
const count = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? Math.min(MAX_TOKENS, Math.max(0, Math.round(value))) : 0

/** The origin of `address`, or undefined when it is not one a request can go to. Path, query and credentials are dropped. */
export function destinationOf (address: string): string | undefined {
  try {
    const parsed = new URL(address)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.origin : undefined
  } catch {
    return undefined
  }
}

/** An entry made of the known fields alone, or undefined when one is missing or wrong: anything else a value carries is dropped here. */
export function sanitize (value: unknown): LedgerEntry | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const raw = value as Record<string, unknown>
  const caller = text(raw.caller)
  const provider = text(raw.provider)
  const model = text(raw.model)
  const destination = typeof raw.destination === 'string' ? destinationOf(raw.destination) : undefined
  if (typeof raw.at !== 'number' || !Number.isFinite(raw.at) || caller === undefined || provider === undefined || model === undefined || destination === undefined) return undefined
  if (typeof raw.outcome !== 'string' || !OUTCOMES.has(raw.outcome)) return undefined
  const thinkingGiven = count(raw.thinkingGiven)
  return { at: raw.at, caller, provider, model, destination, inputTokens: count(raw.inputTokens), outputTokens: count(raw.outputTokens), outcome: raw.outcome as LedgerOutcome, ...(thinkingGiven > 0 ? { thinkingGiven } : {}) }
}

/** The calls that began at `since` or later, by the connection that answered. */
export function usageSince (entries: readonly LedgerEntry[], since: number): ReadonlyMap<string, CallUsage> {
  const usage = new Map<string, CallUsage>()
  for (const entry of entries) {
    if (entry.at < since) continue
    const before = usage.get(entry.provider)
    usage.set(entry.provider, { calls: (before?.calls ?? 0) + 1, inputTokens: (before?.inputTokens ?? 0) + entry.inputTokens, outputTokens: (before?.outputTokens ?? 0) + entry.outputTokens })
  }
  return usage
}

/** The calls of pages the person did not install (a site, an extension), counted by how each ended: a fixed word and a number, never who asked. */
export function siteOutcomes (entries: readonly LedgerEntry[]): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const entry of entries) {
    const kind = parsePrincipal(entry.caller)?.kind
    if (kind === 'site' || kind === 'extension') counts[entry.outcome] = (counts[entry.outcome] ?? 0) + 1
  }
  return counts
}

/** The origin of the site a caller stands for: the site itself, or the site that offers the integration. Undefined for the browser's own callers and anything else. */
function siteOfCaller (caller: string): string | undefined {
  const parsed = parsePrincipal(caller)
  return parsed?.kind === 'site' || parsed?.kind === 'integration' ? parsed.origin : undefined
}

export function createCallLedger (options: CallLedgerOptions): CallLedger {
  const { now, storage } = options
  const isPrivate = options.privateSession === true
  let kept: LedgerEntry[] = []
  if (!isPrivate) {
    try {
      const stored = storage?.load()
      if (Array.isArray(stored)) kept = stored.map(sanitize).filter((entry): entry is LedgerEntry => entry !== undefined)
    } catch {
      kept = []
    }
  }

  /** Drops what is too old, then what is over the bound, oldest first. */
  function trim (): void {
    const oldest = now() - Math.min(MAX_LEDGER_AGE_MS, options.maxAgeMs?.() ?? MAX_LEDGER_AGE_MS)
    kept = kept.filter((entry) => entry.at >= oldest).slice(-MAX_LEDGER_ENTRIES)
  }
  function persist (): void {
    if (isPrivate) return
    try {
      storage?.save(kept)
    } catch (error) {
      console.error('[models] the call record could not be saved:', error instanceof Error ? error.message : 'unknown error')
    }
  }
  const loaded = kept.length
  trim()
  // A shorter retention than the file was written under leaves nothing on disk past it.
  if (kept.length < loaded) persist()
  const listeners = new Set<() => void>()
  const changed = (): void => {
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch (error) {
        console.error('[models] a listener of the call record failed:', error instanceof Error ? error.message : 'unknown error')
      }
    }
  }

  return {
    record (entry) {
      if (isPrivate) return
      const clean = sanitize(entry)
      if (clean === undefined) return
      kept.push(clean)
      trim()
      persist()
      changed()
    },
    entries () {
      trim()
      return [...kept]
    },
    clear () {
      kept = []
      persist()
      changed()
    },
    forget (provider) {
      kept = kept.filter((entry) => entry.provider !== provider)
      persist()
      changed()
    },
    forgetBetween (from, to) {
      kept = kept.filter((entry) => entry.at < from || entry.at > to)
      persist()
      changed()
    },
    forgetSite (origin) {
      kept = kept.filter((entry) => siteOfCaller(entry.caller) !== origin)
      persist()
      changed()
    },
    retentionChanged () {
      const before = kept.length
      trim()
      if (kept.length === before) return
      persist()
      changed()
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
