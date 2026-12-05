// What puts the code grants of an integration back after an update that failed: each group as it stood, with the daily limit its row held. The ledger gives a
// metered group the default of its holder's kind when it is told no figure, and an integration's default is no limit, so a put-back that carried none would loosen
// a limit the person chose. A metered group whose figure was not known is left out of the answer, and the refusal says so; so is every group of a code the rules refuse now, which the
// put-back never gives back live. What the answer leaves out the record that is put back does not list either, so that the entry never shows on a group the ledger lacks.
import { NO_DAILY_LIMIT } from '../../broker/grants/code-grant-storage.js'
import type { CodeGrant, DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { BrokerUseMethods, BudgetHolding, CodeGrantAnswer } from '../../broker/use-contracts.js'
import type { GrantedUse } from '../../integrations/grant-record.js'
import type { StandardsRead } from './planned-uses.js'

/** The metered groups `principal` holds in the ledger, with their figures; undefined when the ledger cannot be read, which leaves every metered group's figure unknown. */
export function readHeldBudgets (use: Pick<BrokerUseMethods, 'budgets'>, principal: Principal): readonly BudgetHolding[] | undefined {
  try {
    return use.budgets.holdings(principal)
  } catch (error) {
    console.warn(`[integrations] the daily limits of ${principal} could not be read: ${String(error)}`)
    return undefined
  }
}

export interface PutBack {
  /** What the ledger is given: every group the record listed that the rules allow, each metered one with the figure it held. */
  readonly answer: CodeGrantAnswer
  /** The metered groups left out because their figure was not known, as `CODE.group`. */
  readonly left: readonly string[]
  /** The record's uses without the groups the answer leaves out: a code the record held stays, with no group, as the entry reads a code the person switched off. */
  readonly uses: readonly GrantedUse[]
  /** The codes the rules refuse now whose groups the record listed, each with how many: not given back, and told in the log (no principal and no origin, which are the person's own). */
  readonly refusedLeft: ReadonlyMap<string, number>
}

/**
 * The answer that puts `uses` back, given the figures `held` read before the update changed anything and the codes the rules `refused` now. A no-limit figure is the integration's default
 * and is read, never written. The standards are the ones the grants were given under, so `meterOf` says what the figures were held for.
 */
export function putBackAnswer (uses: readonly GrantedUse[], held: readonly BudgetHolding[] | undefined, standards: StandardsRead, refused: ReadonlySet<string>): PutBack {
  const left: string[] = []
  const refusedLeft = new Map<string, number>()
  const groups = uses.map((use) => {
    if (refused.has(use.code)) {
      if (use.groups.length > 0) refusedLeft.set(use.code, (refusedLeft.get(use.code) ?? 0) + use.groups.length)
      return { code: use.code, groups: [] }
    }
    const module = standards.view.lookup(use.code)?.code ?? use.code
    const budgets: Record<string, DailyBudget> = {}
    const kept = use.groups.filter((group) => {
      if (standards.view.meterOf(use.code, group) == null) return true
      const figure = held?.find((each) => each.code === module && each.group === group)?.budget
      if (figure === undefined) {
        left.push(`${use.code}.${group}`)
        return false
      }
      if (figure !== NO_DAILY_LIMIT) budgets[group] = figure
      return true
    })
    return { code: use.code, groups: kept, ...(Object.keys(budgets).length === 0 ? {} : { budgets }) }
  })
  return { answer: { decision: 'remembered', groups }, left, uses: groups.map((use) => ({ code: use.code, groups: use.groups })), refusedLeft }
}

/** The log line for groups an undone update did not give back because the rules refuse their code now: the codes and how many groups of each, and nothing of whose they are. */
export const refusedLeftWords = (refusedLeft: ReadonlyMap<string, number>): string =>
  `[integrations] an update was undone and ${[...refusedLeft.values()].reduce((sum, count) => sum + count, 0)} group(s) were not given back, because the rules refuse their code now: ${[...refusedLeft].map(([code, count]) => `${code} (${count})`).join(', ')}`

/** What a refusal adds when groups were left out of the put-back. */
export const leftOutWords = (left: readonly string[]): string =>
  left.length === 0 ? '' : ` The daily limit of ${left.join(', ')} could not be read, so ${left.length === 1 ? 'that permission was' : 'those permissions were'} not put back.`

export interface Reconciled {
  /** The rows the ledger holds that the record does not list, or of a code the rules refuse now: each is taken alone, and nothing else the principal holds is touched, so a row it keeps keeps its daily limit. */
  readonly revoke: readonly { readonly code: string, readonly group: string }[]
  /** The groups the record lists that the ledger lacks, by code, each metered one with the figure its row held. A metered group whose figure is not known is not here. */
  readonly restore: ReadonlyMap<string, { readonly groups: readonly string[], readonly budgets: Readonly<Record<string, DailyBudget>> }>
  /** The metered groups left out because their figure was not known, as `CODE.group`. */
  readonly left: readonly string[]
  /** The codes the rules refuse now whose groups the record listed, each with how many: neither held nor listed, and told in the log (no principal and no origin, which are the person's own). */
  readonly refusedLeft: ReadonlyMap<string, number>
  /** The record's uses without the groups the ledger is not given: a code the record held stays, with no group, as the entry reads a code the person switched off. */
  readonly uses: readonly GrantedUse[]
}

/**
 * What brings the ledger to what a record lists and no more, from the rows it `held` and the figures `limits` read before the update changed anything. Nothing here forgets a principal, so the daily limit
 * of a row the ledger still holds stays; a group the ledger lacks is given again with the figure it held, and one that cannot be given a figure is left out of the record as well as of the ledger.
 */
export function reconcile (listed: readonly GrantedUse[], held: readonly CodeGrant[], limits: readonly BudgetHolding[] | undefined, standards: StandardsRead, refused: ReadonlySet<string>): Reconciled {
  const holds = (code: string, group: string): boolean => held.some((row) => row.code === code && row.group === group)
  const kept = (code: string, group: string): boolean => !refused.has(code) && listed.some((use) => use.code === code && use.groups.includes(group))
  const left: string[] = []
  const refusedLeft = new Map<string, number>()
  const restore = new Map<string, { groups: readonly string[], budgets: Readonly<Record<string, DailyBudget>> }>()
  const uses = listed.map((use) => {
    if (refused.has(use.code)) {
      if (use.groups.length > 0) refusedLeft.set(use.code, (refusedLeft.get(use.code) ?? 0) + use.groups.length)
      return { code: use.code, groups: [] }
    }
    const module = standards.view.lookup(use.code)?.code ?? use.code
    const budgets: Record<string, DailyBudget> = {}
    const lacking: string[] = []
    const groups = use.groups.filter((group) => {
      if (holds(use.code, group)) return true
      if (standards.view.meterOf(use.code, group) != null) {
        const figure = limits?.find((each) => each.code === module && each.group === group)?.budget
        if (figure === undefined) {
          left.push(`${use.code}.${group}`)
          return false
        }
        budgets[group] = figure
      }
      lacking.push(group)
      return true
    })
    if (lacking.length > 0) restore.set(use.code, { groups: lacking, budgets })
    return { code: use.code, groups }
  })
  return { revoke: held.filter((row) => !kept(row.code, row.group)).map((row) => ({ code: row.code, group: row.group })), restore, left, refusedLeft, uses }
}

/** Makes the ledger of `principal` what `plan` says: a row the record does not list is taken away, a group it lists that the ledger lacks is put back as the remembered grant it was. Each step stands alone, so one that fails leaves the others done. */
export function applyReconciled (use: Pick<BrokerUseMethods, 'revokePrincipal' | 'restorePrincipal'>, principal: Principal, plan: Reconciled): void {
  for (const row of plan.revoke) {
    try {
      use.revokePrincipal(principal, row.code, row.group)
    } catch (revoking) {
      console.warn(`[integrations] the group ${row.group} of ${row.code} was not taken from ${principal}, which its record does not list: ${String(revoking)}`)
    }
  }
  for (const [code, { groups, budgets }] of plan.restore) {
    try {
      use.restorePrincipal(principal, code, groups, budgets)
    } catch (restoring) {
      console.warn(`[integrations] the code grants of ${principal} were not put back: ${String(restoring)}`)
    }
  }
}
