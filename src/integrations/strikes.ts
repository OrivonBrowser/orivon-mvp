// What counts against an integration that answers badly, and what clears it. Three strikes inside ten minutes make it failing; a call
// answered in the shape the standard defines clears them. A failing integration is skipped for a while, then one call is let through to
// find out, so one that has recovered is used again without the person doing anything. Deadlines that one caller alone saw missed (a site can ask what
// cannot be answered in time) leave it out for that caller only, until a second caller or the browser sees one. Pure: the clock comes in, nothing is stored.

/** Strikes inside the window that make an integration failing. */
export const STRIKE_LIMIT = 3
/** A strike counts against an integration this long. */
export const STRIKE_WINDOW_MS = 10 * 60_000
/** A failing integration is skipped this long after its last strike; then a call is let through to find out whether it recovered. */
export const RETRY_AFTER_MS = 60_000

/** A strike older than the window is forgotten when it is read; a flood of them inside it keeps no more than this many, the newest. */
const MOST_KEPT = 100

/**
 * A deadline missed, a reply that is not what the standard defines, a host that stopped and was started again, a connection a tunnel's
 * code would not open, or something an integration reported of itself in words of its own (`report`).
 */
export type StrikeKind = 'deadline' | 'malformed' | 'crash' | 'refused' | 'reported'

export interface Failing {
  /** When the strike that made it failing came (milliseconds since the epoch). */
  readonly since: number
  /** Strikes inside the window now. */
  readonly strikes: number
  /** The kind of every strike inside the window, or `mixed` when they differ. */
  readonly kind: StrikeKind | 'mixed'
  /** The words of the latest report, when the strikes are reports. */
  readonly words?: string
}

/** What the router saw of each call, by the id of the provider that was asked. */
export interface ProviderOutcomes {
  /** About to ask the provider. False when it is failing and another call is already finding out whether it recovered, or it was tried too recently: leave it out. */
  asked (providerId: string, caller?: string): boolean
  /** The provider answered in the shape the standard defines. */
  answered (providerId: string): void
  /** The provider did not answer by the call's deadline; `askedAt` is when the call was made. Calls that were in flight together count as one miss. `caller` is who the call served; left out, the browser itself. */
  missed (providerId: string, askedAt?: number, caller?: string): void
}

export interface Strikes {
  /**
   * Counts a strike against `id`. Returns the integration's failing state when this strike left it failing. A deadline strike for a call made at
   * `askedAt` is not counted when the last deadline strike came after that moment: the calls were in flight together, and one stall is one strike.
   */
  record (id: string, kind: StrikeKind, askedAt?: number, by?: string): Failing | undefined
  /** Counts a strike of kind `reported` against `id`, with the words the integration gave: what a person reads when it makes `id` failing. As `record` otherwise. */
  report (id: string, words: string): Failing | undefined
  /** How many strikes `id` holds inside the window now, failing or not. */
  count (id: string): number
  /** An answer in the shape the standard defines: clears every strike. True when the integration was failing. */
  clean (id: string): boolean
  /** Whether `id` is failing now, and since when. */
  failing (id: string): Failing | undefined
  /** Whether the router leaves `id` out of the order now: failing, and either struck or tried too recently to try again. A pure read. */
  skipped (id: string): boolean
  /** About to ask `id`. Leaves it out (false) when `skipped`; otherwise, for a failing integration, stamps the trial that finds out whether it recovered, so no other call is let through until it ends. */
  asked (id: string, by?: string): boolean
  /** The moment `id` stops failing if nothing else goes wrong, or undefined when it is not failing. */
  lapseAt (id: string): number | undefined
  /** The integration is gone: nothing about it is kept. */
  forget (id: string): void
  /** Called with the id whenever an integration starts failing or stops. Returns the removal. */
  onChange (listener: (id: string) => void): () => void
}

export interface StrikesOptions {
  readonly now?: () => number
}

interface Tally {
  strikes: Array<{ readonly at: number, readonly kind: StrikeKind, readonly words?: string, readonly by?: string }>
  since: number | undefined
  /** When the call that is finding out whether a failing integration recovered was made. */
  trial: number | undefined
  /** When the last deadline strike was counted. */
  lastDeadline: number | undefined
}

const COUNT_WORDS: Readonly<Record<Failing['kind'], (times: string, failing: Failing) => string>> = {
  deadline: (times) => `did not answer ${times}`,
  malformed: (times) => `answered in a shape the standard does not allow ${times}`,
  crash: (times) => `stopped ${times}`,
  refused: (times) => `refused a connection ${times}`,
  reported: (times, failing) => `says ${failing.words ?? 'something is wrong'}, ${times}`,
  mixed: (times) => `failed ${times}`
}

/** What a person reads after 'Failing:': 'did not answer 3 times', or, for what an integration reported, 'says <its words>, 3 times' (the caller puts the integration's name before it). */
export function failingWords (failing: Failing): string {
  return COUNT_WORDS[failing.kind](`${String(failing.strikes)} times`, failing)
}

export function createStrikes (options: StrikesOptions = {}): Strikes {
  const now = options.now ?? Date.now
  const records = new Map<string, Tally>()
  const listeners = new Set<(id: string) => void>()

  const announce = (id: string): void => {
    for (const listener of [...listeners]) listener(id)
  }

  /** The strikes still inside the window; a record with none is dropped. */
  function fresh (id: string): Tally | undefined {
    const record = records.get(id)
    if (record === undefined) return undefined
    const oldest = now() - STRIKE_WINDOW_MS
    record.strikes = record.strikes.filter((strike) => strike.at > oldest)
    if (record.strikes.length === 0) {
      records.delete(id)
      if (record.since !== undefined) announce(id)
      return undefined
    }
    if (record.strikes.length < STRIKE_LIMIT && record.since !== undefined) {
      record.since = undefined
      record.trial = undefined
      announce(id)
    }
    return record
  }

  function stateOf (record: Tally): Failing | undefined {
    if (record.since === undefined) return undefined
    const kinds = new Set(record.strikes.map((strike) => strike.kind))
    const [only] = kinds
    const words = [...record.strikes].reverse().find((strike) => strike.words !== undefined)?.words
    return { since: record.since, strikes: record.strikes.length, kind: kinds.size === 1 && only !== undefined ? only : 'mixed', ...(words === undefined ? {} : { words }) }
  }

  /** Failing, and either struck or tried within the retry time. */
  function holdsOff (record: Tally): boolean {
    if (record.since === undefined) return false
    const last = record.strikes[record.strikes.length - 1]
    if (last !== undefined && now() - last.at < RETRY_AFTER_MS) return true
    return record.trial !== undefined && now() - record.trial < RETRY_AFTER_MS
  }

  /** Whether the strikes are more than one caller's word: any of no caller, or of two. */
  const shared = (record: Tally): boolean => record.strikes.some((strike) => strike.by === undefined) || new Set(record.strikes.map((strike) => strike.by)).size > 1

  /** Whether the strikes `by` alone caused hold it off the integration for now. */
  function holdsOffCaller (record: Tally, by: string): boolean {
    const own = record.strikes.filter((strike) => strike.by === by)
    return own.length >= STRIKE_LIMIT && now() - (own[own.length - 1]?.at ?? 0) < RETRY_AFTER_MS
  }

  function count (id: string, kind: StrikeKind, askedAt: number | undefined, words: string | undefined, by?: string): Failing | undefined {
    const time = now()
    const record = fresh(id) ?? { strikes: [], since: undefined, trial: undefined, lastDeadline: undefined }
    if (kind === 'deadline') {
      if (askedAt !== undefined && record.lastDeadline !== undefined && askedAt <= record.lastDeadline) return stateOf(record)
      record.lastDeadline = time
    }
    record.trial = undefined
    record.strikes.push({ at: time, kind, ...(words === undefined ? {} : { words }), ...(by === undefined ? {} : { by }) })
    if (record.strikes.length > MOST_KEPT) record.strikes.splice(0, record.strikes.length - MOST_KEPT)
    records.set(id, record)
    const was = record.since !== undefined
    if (record.strikes.length >= STRIKE_LIMIT && record.since === undefined && shared(record)) record.since = time
    const state = stateOf(record)
    if (!was && state !== undefined) announce(id)
    return state
  }

  return {
    record: (id, kind, askedAt, by) => count(id, kind, askedAt, undefined, by),
    report: (id, words) => count(id, 'reported', undefined, words),
    count: (id) => fresh(id)?.strikes.length ?? 0,
    clean (id) {
      const record = fresh(id)
      if (record === undefined) return false
      records.delete(id)
      const was = record.since !== undefined
      if (was) announce(id)
      return was
    },
    failing: (id) => {
      const record = fresh(id)
      return record === undefined ? undefined : stateOf(record)
    },
    skipped (id) {
      const record = fresh(id)
      return record !== undefined && holdsOff(record)
    },
    asked (id, by) {
      const record = fresh(id)
      if (record === undefined) return true
      if (record.since === undefined) return by === undefined || !holdsOffCaller(record, by)
      if (holdsOff(record)) return false
      record.trial = now()
      return true
    },
    lapseAt (id) {
      const record = fresh(id)
      if (record === undefined || record.since === undefined) return undefined
      const deciding = record.strikes[record.strikes.length - STRIKE_LIMIT]
      return deciding === undefined ? undefined : deciding.at + STRIKE_WINDOW_MS
    },
    forget (id) {
      const record = records.get(id)
      records.delete(id)
      if (record?.since !== undefined) announce(id)
    },
    onChange (listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
