// What each connection was used for, per day: calls, tokens and how they ended. No site, model or content.
import type { KeptText } from './storage.js'

const NAME = 'usage'
const KEPT_DAYS = 30
const DAY_MS = 24 * 60 * 60 * 1000

export interface DayUsage {
  readonly calls: number
  readonly inputTokens: number
  readonly outputTokens: number
  /** How many calls ended each way. */
  readonly outcomes: Readonly<Record<string, number>>
}

export interface UsageRecord {
  record: (connection: string, outcome: string, usage: { readonly inputTokens: number, readonly outputTokens: number }) => void
  today: (connection: string) => DayUsage
  /** Every day kept, added up. */
  total: (connection: string) => DayUsage
  forget: (connection: string) => void
}

const NONE: DayUsage = { calls: 0, inputTokens: 0, outputTokens: 0, outcomes: {} }
/** The day of this computer's clock. */
const dayOf = (at: number): string => { const day = new Date(at); return `${String(day.getFullYear())}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}` }

function added (a: DayUsage, b: DayUsage): DayUsage {
  const outcomes = { ...a.outcomes }
  for (const [name, count] of Object.entries(b.outcomes)) outcomes[name] = (outcomes[name] ?? 0) + count
  return { calls: a.calls + b.calls, inputTokens: a.inputTokens + b.inputTokens, outputTokens: a.outputTokens + b.outputTokens, outcomes }
}

type Days = Record<string, Record<string, DayUsage>>

export function createUsageRecord ({ kept, now }: { readonly kept: KeptText, readonly now: () => number }): UsageRecord {
  function read (): Days {
    try {
      const parsed = JSON.parse(kept.get(NAME) ?? '{}') as unknown
      return typeof parsed === 'object' && parsed !== null ? parsed as Days : {}
    } catch {
      return {}
    }
  }
  const days = read()
  const save = (): void => {
    try {
      kept.set(NAME, JSON.stringify(days))
    } catch {
      // A record that cannot be written costs the counts, never the call.
    }
  }
  return {
    record (connection, outcome, usage) {
      const at = now()
      const oldest = dayOf(at - KEPT_DAYS * DAY_MS)
      for (const day of Object.keys(days)) if (day < oldest) delete days[day]
      const day = (days[dayOf(at)] ??= {})
      day[connection] = added(day[connection] ?? NONE, { calls: 1, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens, outcomes: { [outcome]: 1 } })
      save()
    },
    today: (connection) => days[dayOf(now())]?.[connection] ?? NONE,
    total: (connection) => Object.values(days).reduce((sum, day) => added(sum, day[connection] ?? NONE), NONE),
    forget (connection) {
      for (const day of Object.values(days)) delete day[connection]
      save()
    }
  }
}
