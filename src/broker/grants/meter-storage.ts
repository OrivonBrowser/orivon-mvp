// What a stored day's count of a metered group is, and how a stored list is read back. The store is untrusted disk content:
// a row survives only if its code parses, its group is a group name and every number is a count.

import { isGroupId, parseStandardCode } from '../policy/standard-code.js'
import type { Principal } from '../policy/principal.js'

/** What one principal used of one metered group on one local day. */
export interface MeterRow {
  readonly code: string
  readonly group: string
  /** The local day the count is for, `YYYY-MM-DD`. */
  readonly day: string
  readonly used: number
}

/** The rows one principal may have stored: the metered groups it holds are few, and a day's rows are all that is kept. */
export const MAX_METER_ROWS_PER_PRINCIPAL = 64

/** Synchronous for the reason `CodeGrantStorage` is: a count that was told to the caller must be on disk. */
export interface MeterStorage {
  /** The stored rows of a principal; undefined for none, or for a file that could not be read as rows. */
  readonly read: (principal: Principal) => readonly MeterRow[] | undefined
  readonly write: (principal: Principal, rows: readonly MeterRow[]) => void
  /** A no-op for a principal with nothing stored. */
  readonly delete: (principal: Principal) => void
  readonly listPrincipals: () => readonly Principal[]
}

const DAY = /^\d{4}-\d{2}-\d{2}$/

function rowOf (value: unknown): MeterRow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { code, group, day, used } = value as Record<string, unknown>
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (typeof day !== 'string' || !DAY.test(day)) return null
  if (!Number.isSafeInteger(used) || (used as number) < 0) return null
  return { code, group, day, used: used as number }
}

/** The usable rows of a parsed list, first of each (code, group) and at most the per-principal cap; undefined when it is not a list. */
export function parseMeterRows (value: unknown): readonly MeterRow[] | undefined {
  if (!Array.isArray(value)) return undefined
  const rows: MeterRow[] = []
  const seen = new Set<string>()
  for (const candidate of value as unknown[]) {
    const row = rowOf(candidate)
    if (row === null) continue
    const key = `${row.code}\n${row.group}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push(row)
    if (rows.length === MAX_METER_ROWS_PER_PRINCIPAL) break
  }
  return rows
}
