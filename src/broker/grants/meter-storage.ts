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
  /**
   * The hash of the origin of the chain root a nested call served, when this is what that root spent through the principal; absent for the
   * principal's own total. A hash, never the origin: the file names no site that used an integration.
   */
  readonly root?: string
}

/** The rows one principal may have stored: the metered groups it holds are few, and a day's rows are all that is kept. */
export const MAX_METER_ROWS_PER_PRINCIPAL = 64

/** The rows of roots one principal may have stored, besides its totals: the sites that were granted an integration's code are few, and the newest are kept. */
export const MAX_ROOT_ROWS_PER_PRINCIPAL = 256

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
/** What `originHash` returns. A row that names a root any other way is no row of a root, and never the principal's total. */
const ROOT_HASH = /^[0-9a-f]{64}$/

function rowOf (value: unknown): MeterRow | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { code, group, day, used } = value as Record<string, unknown>
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (typeof day !== 'string' || !DAY.test(day)) return null
  if (!Number.isSafeInteger(used) || (used as number) < 0) return null
  if (!Object.hasOwn(value, 'root')) return { code, group, day, used: used as number }
  const { root } = value as Record<string, unknown>
  return typeof root === 'string' && ROOT_HASH.test(root) ? { code, group, day, used: used as number, root } : null
}

/**
 * The usable rows of a parsed list; undefined when it is not a list. The principal's totals come first, the first of each (code, group) up
 * to the per-principal cap; the rows of roots follow, the first of each (code, group, root) and the newest up to their own cap.
 */
export function parseMeterRows (value: unknown): readonly MeterRow[] | undefined {
  if (!Array.isArray(value)) return undefined
  const totals: MeterRow[] = []
  const roots: MeterRow[] = []
  const seen = new Set<string>()
  for (const candidate of value as unknown[]) {
    const row = rowOf(candidate)
    if (row === null) continue
    const key = `${row.code}\n${row.group}\n${row.root ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    if (row.root === undefined) {
      if (totals.length < MAX_METER_ROWS_PER_PRINCIPAL) totals.push(row)
    } else {
      roots.push(row)
    }
  }
  return [...totals, ...roots.slice(-MAX_ROOT_ROWS_PER_PRINCIPAL)]
}
