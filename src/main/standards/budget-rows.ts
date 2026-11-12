// What the pages where the person sees and sets a daily budget are told, and what they may ask. The Web3sites section of Settings and an
// integration's page on orivon://integrations draw the same row: the metered group, today's use against the budget, the calls refused,
// and a number to change. The broker holds the budgets and the counts (`BudgetHolding`); the words are made here, so a page draws what
// it is sent and decides nothing. A change comes in as a request from one of those two pages and is checked here before the broker is asked.
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { isDailyBudget, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { BrokerUseMethods, BudgetHolding } from '../../broker/use-contracts.js'
import { NO_LIMIT_WORDS, emptyMeansWords, refusedWords, useWords } from '../consent/daily-budget.js'

/** One metered group a holder has been granted, as a page draws it. */
export interface BudgetRow {
  /** The module's code: what a change names. */
  readonly code: string
  readonly group: string
  /** "AI model (respond)": the module's title and the group. */
  readonly words: string
  readonly unit: string
  /** The daily budget; null when the holder has no limit. */
  readonly budget: number | null
  readonly used: number
  readonly refused: number
  /** "12,000 of 200,000 tokens used today". */
  readonly usage: string
  /** "2 calls refused today for the limit"; absent when none was. */
  readonly refusedWords?: string
  /** What follows the box: "tokens a day", or "tokens a day (empty means no limit)" on a row that may be left empty. */
  readonly after: string
  /** What an empty box means, in the words it shows ("No limit"). Present only on a row of a holder that may have no limit: clearing the box takes the cap off. */
  readonly emptyWords?: string
  /** The bounds a budget has; the page keeps its box between them and main checks them again. */
  readonly min: number
  readonly max: number
}

/**
 * The rows of `holdings`, titled by `titleOf` (the module's title, or undefined for a module this browser no longer describes). `mayBeUnlimited`
 * is whether the holder is one the browser leaves uncapped: its rows say what an empty box means, and it can be cleared.
 */
export function budgetRowsOf (holdings: readonly BudgetHolding[], titleOf: (code: string) => string | undefined, mayBeUnlimited = false): readonly BudgetRow[] {
  return holdings.map(({ code, group, unit, budget, used, refused }): BudgetRow => {
    const gone = refusedWords(refused)
    return {
      code,
      group,
      words: `${titleOf(code) ?? code} (${group})`,
      unit,
      budget: budget === NO_DAILY_LIMIT ? null : budget,
      used,
      refused,
      usage: useWords(unit, used, budget),
      ...(gone === undefined ? {} : { refusedWords: gone }),
      after: mayBeUnlimited ? emptyMeansWords(unit) : `${unit} a day`,
      ...(mayBeUnlimited ? { emptyWords: NO_LIMIT_WORDS } : {}),
      min: MIN_DAILY_BUDGET,
      max: MAX_DAILY_BUDGET
    }
  })
}

/** What a request to change a budget names. */
export interface BudgetChange {
  readonly code: string
  readonly group: string
  readonly dailyBudget: DailyBudget
}

/**
 * The change a page's request asks for, or null when any field is not what it should be: a standard code, a group name and a whole number
 * inside the budget bounds, or `null` for a box cleared, which is no limit. Whether the holder may have no limit is `budgetSettings`' to say.
 */
export function budgetChangeOf (request: { readonly code?: unknown, readonly group?: unknown, readonly dailyBudget?: unknown }): BudgetChange | null {
  const { code, group, dailyBudget } = request
  if (typeof code !== 'string' || parseStandardCode(code) === null) return null
  if (typeof group !== 'string' || !isGroupId(group)) return null
  if (dailyBudget === null) return { code, group, dailyBudget: NO_DAILY_LIMIT }
  if (!isDailyBudget(dailyBudget)) return null
  return { code, group, dailyBudget }
}

/** The two things the pages do with budgets: read a holder's rows, and set one. A holder is a site's origin or an integration's principal. */
export interface BudgetSettings {
  readonly rowsFor: (holder: string) => readonly BudgetRow[]
  /** Whether the holder had such a grant. A budget of no limit is set only for a holder that may have one; for any other it is not set and this is false. */
  readonly set: (holder: string, change: BudgetChange) => boolean
}

/**
 * The settings over the broker's budgets. The broker is read at each call, because it is published after the pages start; until it is, a
 * holder has no rows and nothing is changed. `mayBeUnlimited` says which holders the browser leaves uncapped (the AI agent that comes with
 * it): their rows offer an empty box, and only they take a change to no limit.
 */
export function budgetSettings (broker: () => { readonly use: Pick<BrokerUseMethods, 'budgets'> } | undefined, titleOf: (code: string) => string | undefined, mayBeUnlimited: (holder: string) => boolean = () => false): BudgetSettings {
  return {
    rowsFor: (holder) => {
      try {
        const use = broker()?.use
        return use === undefined ? [] : budgetRowsOf(use.budgets.holdings(holder), titleOf, mayBeUnlimited(holder))
      } catch (error) {
        console.error('[budgets] a holder\'s budgets could not be read:', error)
        return []
      }
    },
    set: (holder, { code, group, dailyBudget }) => dailyBudget === NO_DAILY_LIMIT && !mayBeUnlimited(holder) ? false : broker()?.use.budgets.change(holder, code, group, dailyBudget) ?? false
  }
}
