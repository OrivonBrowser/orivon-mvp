// What puts the code grants of an integration back after an update that failed: each group as it stood, with the daily limit its row held. The ledger gives a
// metered group the default of its holder's kind when it is told no figure, and an integration's default is no limit, so a put-back that carried none would loosen
// a limit the person chose. A metered group whose figure was not known is left out of the answer, and the refusal says so; so is every group of a code the rules refuse now, which the
// put-back never gives back live. What the answer leaves out the record that is put back does not list either, so that the entry never shows on a group the ledger lacks.
import { NO_DAILY_LIMIT } from '../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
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
