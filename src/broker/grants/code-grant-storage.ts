// What a persisted code grant is, and how a stored list is read back. The store is untrusted disk
// content: a row survives only if its code parses, its group is a group name and every field has
// the type it should.

import { isGroupId, parseStandardCode } from '../policy/standard-code.js'
import type { Principal } from '../policy/principal.js'

export type CodeGrantDuration = 'remembered' | 'this-time'

/** Whether the source the site loaded from was one the person had checked when the grant was given, and for one that was not, over which transport. */
export type GivenUnder = 'checked' | 'unchecked-https' | 'unchecked-http'

/** One group of one standard code, given to one principal. */
export interface CodeGrant {
  readonly principal: Principal
  readonly code: string
  readonly group: string
  readonly grantedAt: number
  readonly duration: CodeGrantDuration
  /** True when the person was asked at install rather than at the first use. */
  readonly askedAtInstall: boolean
  readonly givenUnder?: GivenUnder
  /**
   * For a group the module meters: the most the holder may use in a local day, in the unit of the module's meter. Absent on a row
   * written before the group was metered, which the browser treats as the default budget; set by the person's answer or by the browser's default.
   */
  readonly dailyBudget?: number
}

/** The daily budget a grant of a metered group gets when nothing else says (provisional: what a few long conversations come to). */
export const DEFAULT_DAILY_BUDGET = 200_000

/**
 * The part of an integration's daily budget that one site may spend through it (provisional). Two sites reaching their share still spend the
 * day, so this keeps one site from spending it alone and leaves the total as the bound. What would settle it: practice tests showing that
 * half stops a site that uses an integration the way it is meant to be used, or a budget the person sets for each site in its grant.
 */
export const ROOT_SHARE = 0.5

/** What one site may spend through a holder whose daily budget is `budget`: `ROOT_SHARE` of it rounded down, and at least one unit. */
export const rootShareOf = (budget: number): number => Math.max(1, Math.floor(budget * ROOT_SHARE))

/** The least a daily budget may be: above zero, because none at all is what switching the group off says. */
export const MIN_DAILY_BUDGET = 1

/** The most a daily budget may be; the same bound as the largest number a module's meter states. */
export const MAX_DAILY_BUDGET = 1_000_000_000

/** Whether `value` is a daily budget: a whole number from `MIN_DAILY_BUDGET` to `MAX_DAILY_BUDGET`. */
export const isDailyBudget = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= MIN_DAILY_BUDGET && (value as number) <= MAX_DAILY_BUDGET

/** A remembered grant as stored: the principal is the file's, and the duration is always `remembered`. */
export type PersistedCodeGrant = Omit<CodeGrant, 'principal' | 'duration'>

/** Rows one principal may hold, in memory and on disk. */
export const MAX_CODE_GRANTS_PER_PRINCIPAL = 512

/** Synchronous for the reason `LedgerStorage` is: a caller must not see a change before it is on disk. */
export interface CodeGrantStorage {
  /** The stored rows of a principal; undefined for none, or for a file that could not be read as rows. */
  readonly read: (principal: Principal) => readonly PersistedCodeGrant[] | undefined
  readonly write: (principal: Principal, grants: readonly PersistedCodeGrant[]) => void
  /** A no-op for a principal with nothing stored. */
  readonly delete: (principal: Principal) => void
  readonly listPrincipals: () => readonly Principal[]
}

/** A stored `unchecked`, from before the transport was recorded, is read as HTTPS: the stricter of the two. */
const isGivenUnder = (value: unknown): value is GivenUnder | 'unchecked' => value === 'checked' || value === 'unchecked' || value === 'unchecked-https' || value === 'unchecked-http'

function rowOf (value: unknown): PersistedCodeGrant | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { code, group, grantedAt, askedAtInstall, givenUnder, dailyBudget } = value as Record<string, unknown>
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (typeof grantedAt !== 'number' || !Number.isFinite(grantedAt)) return null
  if (askedAtInstall !== undefined && typeof askedAtInstall !== 'boolean') return null
  if (givenUnder !== undefined && !isGivenUnder(givenUnder)) return null
  // A budget that is not a usable number is dropped and the row kept: the group then gets the default, as a row from before it was metered does.
  return {
    code,
    group,
    grantedAt,
    askedAtInstall: askedAtInstall === true,
    ...(givenUnder === undefined ? {} : { givenUnder: givenUnder === 'unchecked' ? 'unchecked-https' : givenUnder }),
    ...(isDailyBudget(dailyBudget) ? { dailyBudget } : {})
  }
}

/** The usable rows of a parsed list, first of each (code, group) and at most the per-principal cap; undefined when it is not a list. */
export function parsePersistedCodeGrants (value: unknown): readonly PersistedCodeGrant[] | undefined {
  if (!Array.isArray(value)) return undefined
  const rows: PersistedCodeGrant[] = []
  const seen = new Set<string>()
  for (const candidate of value as unknown[]) {
    const row = rowOf(candidate)
    if (row === null) continue
    const key = `${row.code}\n${row.group}`
    if (seen.has(key)) continue
    seen.add(key)
    rows.push(row)
    if (rows.length === MAX_CODE_GRANTS_PER_PRINCIPAL) break
  }
  return rows
}
