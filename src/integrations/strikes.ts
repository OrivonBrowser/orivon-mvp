// What counts against an integration that answers badly, and what clears it. Three strikes inside ten minutes make it failing; a call
// answered in the shape the standard defines clears them. A failing integration is skipped for a while, then one call is let through to
// find out, so one that has recovered is used again without the person doing anything. Pure: the clock comes in, nothing is stored.

/** Strikes inside the window that make an integration failing. */
export const STRIKE_LIMIT = 3
/** A strike counts against an integration this long. */
export const STRIKE_WINDOW_MS = 10 * 60_000
/** A failing integration is skipped this long after its last strike; then a call is let through to find out whether it recovered. */
export const RETRY_AFTER_MS = 60_000

/** A deadline missed, a reply that is not what the standard defines, a host that stopped and was started again. */
export type StrikeKind = 'deadline' | 'malformed' | 'crash'

export interface Failing {
  /** When the strike that made it failing came (milliseconds since the epoch). */
  readonly since: number
  /** Strikes inside the window now. */
  readonly strikes: number
  /** The kind of every strike inside the window, or `mixed` when they differ. */
  readonly kind: StrikeKind | 'mixed'
}

/** What the router saw of each call, by the id of the provider that was asked. */
export interface ProviderOutcomes {
  /** The provider answered in the shape the standard defines. */
  answered (providerId: string): void
  /** The provider did not answer by the call's deadline. */
  missed (providerId: string): void
}

export interface Strikes {
  /** Counts a strike against `id`. Returns the integration's failing state when this strike left it failing. */
  record (id: string, kind: StrikeKind): Failing | undefined
  /** An answer in the shape the standard defines: clears every strike. True when the integration was failing. */
  clean (id: string): boolean
  /** Whether `id` is failing now, and since when. */
  failing (id: string): Failing | undefined
  /** Whether the router leaves `id` out of the order now: failing, and tried too recently to try again. */
  skipped (id: string): boolean
  /** The integration is gone: nothing about it is kept. */
  forget (id: string): void
  /** Called with the id whenever an integration starts failing or stops. Returns the removal. */
  onChange (listener: (id: string) => void): () => void
}

export interface StrikesOptions {
  readonly now?: () => number
}

interface Tally {
  strikes: Array<{ readonly at: number, readonly kind: StrikeKind }>
  since: number | undefined
}

const COUNT_WORDS: Readonly<Record<Failing['kind'], (times: string) => string>> = {
  deadline: (times) => `did not answer ${times}`,
  malformed: (times) => `answered in a shape the standard does not allow ${times}`,
  crash: (times) => `stopped ${times}`,
  mixed: (times) => `failed ${times}`
}

/** What a person reads after 'Failing:': 'did not answer 3 times'. */
export function failingWords (failing: Failing): string {
  return COUNT_WORDS[failing.kind](`${String(failing.strikes)} times`)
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
      announce(id)
    }
    return record
  }

  function stateOf (record: Tally): Failing | undefined {
    if (record.since === undefined) return undefined
    const kinds = new Set(record.strikes.map((strike) => strike.kind))
    const [only] = kinds
    return { since: record.since, strikes: record.strikes.length, kind: kinds.size === 1 && only !== undefined ? only : 'mixed' }
  }

  return {
    record (id, kind) {
      const time = now()
      const record = fresh(id) ?? { strikes: [], since: undefined }
      record.strikes.push({ at: time, kind })
      records.set(id, record)
      const was = record.since !== undefined
      if (record.strikes.length >= STRIKE_LIMIT && record.since === undefined) record.since = time
      const state = stateOf(record)
      if (!was && state !== undefined) announce(id)
      return state
    },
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
      if (record === undefined || record.since === undefined) return false
      const last = record.strikes[record.strikes.length - 1]
      return last !== undefined && now() - last.at < RETRY_AFTER_MS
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
