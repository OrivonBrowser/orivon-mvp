// What a persisted code grant is, and how a stored list is read back. The store is untrusted disk
// content: a row survives only if its code parses, its group is a group name and every field has
// the type it should.

import { isGroupId, parseStandardCode, moduleCodeOf, satisfiesCode } from '../policy/standard-code.js'
import { parsePrincipal } from '../policy/principal.js'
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
   * For a group the module meters: the most the holder may use in a local day, in the unit of the module's meter, or `NO_DAILY_LIMIT` when
   * the holder has none. Absent on a row the person never gave a figure for, which the browser reads as the default of the holder's kind
   * (`defaultBudgetOf`): no limit for an integration, `DEFAULT_DAILY_BUDGET` for a site and an extension. A site's and an extension's row may
   * also hold that default as a number, which the browser wrote and reads as unchosen (`isChosenBudget`).
   */
  readonly dailyBudget?: DailyBudget
  /**
   * For a group that is not itself metered but is answered by an integration that spends a metered group for the site: the most the site may
   * use of that metered group in a local day through such integrations, one entry for each metered (code, group), at most `MAX_THROUGH_BUDGETS`.
   * Set by the person's answer to the site's question; absent on a row asked without one, which reads as `unaskedShareOf` the holder's budget.
   */
  readonly throughBudgets?: readonly ThroughBudget[]
}

/** The most a site may use in a local day of a metered group (`code` is the module's, `group` the metered group) through the integrations that answer one of its groups. */
export interface ThroughBudget {
  readonly code: string
  readonly group: string
  readonly dailyBudget: number
}

/** Entries one row may hold: an integration meters few groups, and the newest are kept. */
export const MAX_THROUGH_BUDGETS = 4

/** The daily budget a site's and an extension's grant of a metered group gets when nothing else says (provisional: what a few long conversations come to). */
export const DEFAULT_DAILY_BUDGET = 200_000

/**
 * What a holder of this kind may use of a metered group in a local day when the person set no figure: an integration has no limit, because it is
 * software the person installed to work for them and a day's budget would stop it in the middle of its work; a site and an extension get
 * `DEFAULT_DAILY_BUDGET`, so a page the person only visited cannot spend without one. A site that reaches a model through an integration with no
 * limit is still held to a figure of its own (`unaskedShareOf`).
 */
export const defaultBudgetOfKind = (kind: 'site' | 'integration' | 'extension'): DailyBudget => kind === 'integration' ? NO_DAILY_LIMIT : DEFAULT_DAILY_BUDGET

/** The default budget of a principal that holds grants; that of a site for anything else, so a string that names no holder is never given more than a site. */
export const defaultBudgetOf = (principal: Principal): DailyBudget => defaultBudgetOfKind(parsePrincipal(principal)?.kind === 'integration' ? 'integration' : 'site')

/** The daily budget a row gives its group: the figure it holds, else the default of its holder's kind. */
export const budgetOfGrant = (grant: Pick<CodeGrant, 'principal' | 'dailyBudget'>): DailyBudget => grant.dailyBudget ?? defaultBudgetOf(grant.principal)

/**
 * Whether a row's figure is one the person chose: a figure is held, and it is not the number the browser wrote for a site or an extension that was
 * asked nothing. An integration's row never holds its default (that is no limit, and is not written), so any figure it holds is the person's.
 */
export const isChosenBudget = (grant: Pick<CodeGrant, 'principal' | 'dailyBudget'>): boolean =>
  grant.dailyBudget !== undefined && (defaultBudgetOf(grant.principal) === NO_DAILY_LIMIT || grant.dailyBudget !== DEFAULT_DAILY_BUDGET)

/** The part of a holder's budget that a site starts from, and is held to when no figure was asked of it: half, rounded down. */
export const UNASKED_SHARE = 0.5

/**
 * What one site may spend through a holder whose daily budget is `budget` when its grant carries no figure for it, and what the box in its
 * question starts from: `UNASKED_SHARE` of the budget rounded down, at least one unit. A holder with no limit has no budget to halve, so a
 * site is held to half of the default and stays capped.
 */
export const unaskedShareOf = (budget: DailyBudget): number => Math.max(1, Math.floor((budget === NO_DAILY_LIMIT ? DEFAULT_DAILY_BUDGET : budget) * UNASKED_SHARE))

/** The least a daily budget may be: above zero, because none at all is what switching the group off says. */
export const MIN_DAILY_BUDGET = 1

/** The most a daily budget may be; the same bound as the largest number a module's meter states. */
export const MAX_DAILY_BUDGET = 1_000_000_000

/** Whether `value` is a daily budget: a whole number from `MIN_DAILY_BUDGET` to `MAX_DAILY_BUDGET`. */
export const isDailyBudget = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= MIN_DAILY_BUDGET && (value as number) <= MAX_DAILY_BUDGET

/**
 * What a grant's `dailyBudget` holds for a holder with no daily limit. A value of its own, so no limit is never a missing budget (which is the
 * default), never zero and never a number large enough to look like one; it is written to the file as these words.
 */
export const NO_DAILY_LIMIT = 'no limit'

/** What a grant's budget may be: a daily budget, or no limit. */
export type DailyBudget = number | typeof NO_DAILY_LIMIT

/** Whether `value` is what a grant's budget may hold: a daily budget, or exactly `NO_DAILY_LIMIT`. */
export const isBudgetSetting = (value: unknown): value is DailyBudget => value === NO_DAILY_LIMIT || isDailyBudget(value)

/** Whether `value` is a figure of a row: a whole daily budget (never no limit) for a metered code and group that parse. */
export const isThroughBudget = (value: unknown): value is ThroughBudget => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
  const { code, group, dailyBudget } = value as Record<string, unknown>
  return typeof code === 'string' && parseStandardCode(code) !== null && typeof group === 'string' && isGroupId(group) && isDailyBudget(dailyBudget)
}

/** `entries` with `added` in place of the entry for the same metered (code, group), else after them; the newest `MAX_THROUGH_BUDGETS` stay. */
export function withThroughBudget (entries: readonly ThroughBudget[] | undefined, added: ThroughBudget): readonly ThroughBudget[] {
  const kept = (entries ?? []).filter((entry) => entry.code !== added.code || entry.group !== added.group)
  return [...kept, { code: added.code, group: added.group, dailyBudget: added.dailyBudget }].slice(-MAX_THROUGH_BUDGETS)
}

/** The larger of two budgets: no limit is larger than any number. */
export const largerBudget = (a: DailyBudget, b: DailyBudget): DailyBudget => a === NO_DAILY_LIMIT || b === NO_DAILY_LIMIT ? NO_DAILY_LIMIT : Math.max(a, b)

/** Whether a day's use has reached its budget. No limit is never reached; the use is still counted by whoever calls this. */
export const reachedBudget = (used: number, budget: DailyBudget): boolean => budget !== NO_DAILY_LIMIT && used >= budget

/** A remembered grant as stored: the principal is the file's, and the duration is always `remembered`. */
export type PersistedCodeGrant = Omit<CodeGrant, 'principal' | 'duration'>

/** The number a file that carries no `chosenBudgets` mark holds in the row of every holder that was asked nothing about a metered group. */
const UNMARKED_FILE_DEFAULT = 200_000

/**
 * The rows of a file that carries no `chosenBudgets` mark. Such a file puts a number in the row of every holder that was asked nothing, so an
 * integration's row holding exactly `UNMARKED_FILE_DEFAULT` is read as one the person did not choose and has no figure, which is no limit; any
 * other figure is kept. A file that is written back carries the mark, and from then on every figure an integration's row holds is the person's.
 */
export function withoutUnchosenBudgets (principal: Principal, rows: readonly PersistedCodeGrant[]): readonly PersistedCodeGrant[] {
  if (parsePrincipal(principal)?.kind !== 'integration') return rows
  return rows.map((row) => {
    if (row.dailyBudget !== UNMARKED_FILE_DEFAULT) return row
    const { dailyBudget: _unchosen, ...rest } = row
    return rest
  })
}

/** Rows one principal may hold, in memory and on disk. */
export const MAX_CODE_GRANTS_PER_PRINCIPAL = 512

/** Synchronous for the reason `LedgerStorage` is: a caller must not see a change before it is on disk. */
export interface CodeGrantStorage {
  /** The stored rows of a principal; undefined for none. Throws for a file that is there and could not be read as rows: its rows are unknown, which is not none, so nothing may be written over it. */
  readonly read: (principal: Principal) => readonly PersistedCodeGrant[] | undefined
  readonly write: (principal: Principal, grants: readonly PersistedCodeGrant[]) => void
  /** A no-op for a principal with nothing stored. */
  readonly delete: (principal: Principal) => void
  /** Every principal with a stored file. `unread` is called for each file that is there and could not be read, whose principal is therefore missing from the answer. */
  readonly listPrincipals: (unread?: (error: unknown) => void) => readonly Principal[]
}

/** A stored `unchecked`, from before the transport was recorded, is read as HTTPS: the stricter of the two. */
const isGivenUnder = (value: unknown): value is GivenUnder | 'unchecked' => value === 'checked' || value === 'unchecked' || value === 'unchecked-https' || value === 'unchecked-http'

/** The usable entries of a stored list: each unusable one is dropped, the first of each (code, group) and at most the cap stay; undefined for none. */
function throughOf (value: unknown): readonly ThroughBudget[] | undefined {
  if (!Array.isArray(value)) return undefined
  const kept: ThroughBudget[] = []
  for (const candidate of value as unknown[]) {
    if (!isThroughBudget(candidate) || kept.some((entry) => entry.code === candidate.code && entry.group === candidate.group)) continue
    kept.push({ code: candidate.code, group: candidate.group, dailyBudget: candidate.dailyBudget })
    if (kept.length === MAX_THROUGH_BUDGETS) break
  }
  return kept.length === 0 ? undefined : kept
}

function rowOf (value: unknown): PersistedCodeGrant | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null
  const { code, group, grantedAt, askedAtInstall, givenUnder, dailyBudget, throughBudgets } = value as Record<string, unknown>
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (typeof grantedAt !== 'number' || !Number.isFinite(grantedAt)) return null
  if (askedAtInstall !== undefined && typeof askedAtInstall !== 'boolean') return null
  if (givenUnder !== undefined && !isGivenUnder(givenUnder)) return null
  const through = throughOf(throughBudgets)
  // A budget that is neither a usable number nor exactly `NO_DAILY_LIMIT` is dropped and the row kept: the group then gets the default, as a row from before it was metered does. An unusable
  // figure is dropped the same way and reads as one never asked.
  return {
    code,
    group,
    grantedAt,
    askedAtInstall: askedAtInstall === true,
    ...(givenUnder === undefined ? {} : { givenUnder: givenUnder === 'unchecked' ? 'unchecked-https' : givenUnder }),
    ...(isBudgetSetting(dailyBudget) ? { dailyBudget } : {}),
    ...(through === undefined ? {} : { throughBudgets: through })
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

/** Whether a row on `held` was given against the definition of `defined`: that code, any profile of it, and the lower minors it serves. */
export function isServedBy (defined: string, held: string): boolean {
  const module = moduleCodeOf(held)
  return held === defined || (module !== undefined && module === moduleCodeOf(defined)) || satisfiesCode(defined, held)
}
