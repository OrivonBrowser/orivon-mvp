// What the pages where the person sees and sets a daily budget are told, and what they may ask. The Web3sites section of Settings and an
// integration's page on orivon://integrations draw the same row: the metered group, today's use against the budget, the calls refused,
// and a number to change. The broker holds the budgets and the counts (`BudgetHolding`); the words are made here, so a page draws what
// it is sent and decides nothing. A change comes in as a request from one of those two pages and is checked here before the broker is asked.
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { isDailyBudget, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET } from '../../broker/grants/code-grant-storage.js'
import type { BrokerUseMethods, BudgetHolding } from '../../broker/use-contracts.js'
import { refusedWords, useWords } from '../consent/daily-budget.js'

/** One metered group a holder has been granted, as a page draws it. */
export interface BudgetRow {
  /** The module's code: what a change names. */
  readonly code: string
  readonly group: string
  /** "AI model (respond)": the module's title and the group. */
  readonly words: string
  readonly unit: string
  readonly budget: number
  readonly used: number
  readonly refused: number
  /** "12,000 of 200,000 tokens used today". */
  readonly usage: string
  /** "2 calls refused today for the limit"; absent when none was. */
  readonly refusedWords?: string
  /** What follows the box: "tokens a day". */
  readonly after: string
  /** The bounds a budget has; the page keeps its box between them and main checks them again. */
  readonly min: number
  readonly max: number
}

/** The rows of `holdings`, titled by `titleOf` (the module's title, or undefined for a module this browser no longer describes). */
export function budgetRowsOf (holdings: readonly BudgetHolding[], titleOf: (code: string) => string | undefined): readonly BudgetRow[] {
  return holdings.map(({ code, group, unit, budget, used, refused }): BudgetRow => {
    const gone = refusedWords(refused)
    return {
      code,
      group,
      words: `${titleOf(code) ?? code} (${group})`,
      unit,
      budget,
      used,
      refused,
      usage: useWords(unit, used, budget),
      ...(gone === undefined ? {} : { refusedWords: gone }),
      after: `${unit} a day`,
      min: MIN_DAILY_BUDGET,
      max: MAX_DAILY_BUDGET
    }
  })
}

/** What a request to change a budget names. */
export interface BudgetChange {
  readonly code: string
  readonly group: string
  readonly dailyBudget: number
}

/** The change a page's request asks for, or null when any field is not what it should be: a standard code, a group name and a whole number inside the budget bounds. */
export function budgetChangeOf (request: { readonly code?: unknown, readonly group?: unknown, readonly dailyBudget?: unknown }): BudgetChange | null {
  const { code, group, dailyBudget } = request
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (!isDailyBudget(dailyBudget)) return null
  return { code, group, dailyBudget }
}

/** The two things the pages do with budgets: read a holder's rows, and set one. A holder is a site's origin or an integration's principal. */
export interface BudgetSettings {
  readonly rowsFor: (holder: string) => readonly BudgetRow[]
  /** Whether the holder had such a grant. */
  readonly set: (holder: string, change: BudgetChange) => boolean
}

/**
 * The settings over the broker's budgets. The broker is read at each call, because it is published after the pages start; until it is, a
 * holder has no rows and nothing is changed.
 */
export function budgetSettings (broker: () => { readonly use: Pick<BrokerUseMethods, 'budgets'> } | undefined, titleOf: (code: string) => string | undefined): BudgetSettings {
  return {
    rowsFor: (holder) => {
      try {
        const use = broker()?.use
        return use === undefined ? [] : budgetRowsOf(use.budgets.holdings(holder), titleOf)
      } catch (error) {
        console.error('[budgets] a holder\'s budgets could not be read:', error)
        return []
      }
    },
    set: (holder, { code, group, dailyBudget }) => broker()?.use.budgets.change(holder, code, group, dailyBudget) ?? false
  }
}
