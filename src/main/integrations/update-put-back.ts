// What puts the code grants of an integration back after an update that failed: each group as it stood, with the daily limit its row held. The ledger gives a
// metered group the default of its holder's kind when it is told no figure, and an integration's default is no limit, so a put-back that carried none would loosen
// a limit the person chose. A metered group whose figure was not known is left out of the answer, and the refusal says so.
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
  /** What the ledger is given: every group the record listed, each metered one with the figure it held. */
  readonly answer: CodeGrantAnswer
  /** The metered groups left out because their figure was not known, as `CODE.group`. */
  readonly left: readonly string[]
}

/** The answer that puts `uses` back, given the figures `held` read before the update changed anything. A no-limit figure is the integration's default and is read, never written. */
export function putBackAnswer (uses: readonly GrantedUse[], held: readonly BudgetHolding[] | undefined, standards: StandardsRead): PutBack {
  const left: string[] = []
  const groups = uses.map((use) => {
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
  return { answer: { decision: 'remembered', groups }, left }
}

/** What a refusal adds when groups were left out of the put-back. */
export const leftOutWords = (left: readonly string[]): string =>
  left.length === 0 ? '' : ` The daily limit of ${left.join(', ')} could not be read, so ${left.length === 1 ? 'that permission was' : 'those permissions were'} not put back.`
