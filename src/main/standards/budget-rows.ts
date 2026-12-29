// What the pages where the person sees and sets a daily budget are told, and what they may ask. The Web3sites section of Settings and an
// integration's page on orivon://integrations draw the same row: the metered group, today's use against the budget, the calls refused,
// and a number to change. The broker holds the budgets and the counts (`BudgetHolding`); the words are made here, so a page draws what
// it is sent and decides nothing. A change comes in as a request from one of those two pages and is checked here before the broker is asked.
// A site's panel also lists what the site used through each integration that spends a metered group for it, against the figure it is held
// to, and takes a change of that figure; those lines are made and checked here the same way.
import { parsePrincipal } from '../../broker/policy/principal.js'
import { isGroupId, parseStandardCode } from '../../broker/policy/standard-code.js'
import { isDailyBudget, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT } from '../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { BrokerUseMethods, BudgetHolding, BudgetThrough } from '../../broker/use-contracts.js'
import { NAME_ROOM, NO_LIMIT_WORDS, emptyMeansWords, fitName, refusedWords, throughNote, useWords } from '../consent/daily-budget.js'
import { useGroupWords } from '../consent/use-group-words.js'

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
  /** A line under the use that says what the budget rests on, present on a site's line through an integration when the person set no figure for it. */
  readonly note?: string
  /** The bounds a budget has; the page keeps its box between them and main checks them again. */
  readonly min: number
  readonly max: number
}

/**
 * The rows of `holdings`, titled by `titleOf` (the module's title, or undefined for a module this browser no longer describes). `mayBeUnlimited`
 * is whether the holder is one the browser leaves uncapped (an integration): its rows say what an empty box means, and it can be cleared.
 */
export function budgetRowsOf (holdings: readonly BudgetHolding[], titleOf: (code: string) => string | undefined, mayBeUnlimited = false): readonly BudgetRow[] {
  return holdings.map(({ code, group, unit, budget, used, refused }): BudgetRow => {
    const gone = refusedWords(refused)
    return {
      code,
      group,
      words: useGroupWords(titleOf(code) ?? code, group),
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

/** Whether the browser leaves a holder's daily limit off until the person sets one: an integration's, never a site's or an extension's. */
const mayBeUnlimited = (holder: string): boolean => parsePrincipal(holder)?.kind === 'integration'

/**
 * The settings over the broker's budgets. The broker is read at each call, because it is published after the pages start; until it is, a
 * holder has no rows and nothing is changed. The rows of an integration offer an empty box, and only an integration takes a change to no limit.
 */
export function budgetSettings (broker: () => { readonly use: Pick<BrokerUseMethods, 'budgets'> } | undefined, titleOf: (code: string) => string | undefined): BudgetSettings {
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

/** An installed integration that answers a group a site holds: its principal, which only main reads, and the name it is installed under. */
export interface Answerer {
  readonly principal: string
  readonly name: string
}

/**
 * The lines of what a site used through each integration that spends a metered group for it, titled by `titleOf`: "AI model (respond) through
 * Summary desk", the day so far against the figure the site is held to, and, when the person set none, what it rests on. The integration is named by
 * the name it is installed under, cut as the question cuts it, and never by its principal. A box on a line is never cleared: a site through an
 * integration is always capped.
 */
export function throughRowsOf (lines: ReadonlyArray<{ readonly name: string, readonly through: BudgetThrough }>, titleOf: (code: string) => string | undefined): readonly BudgetRow[] {
  return lines.map(({ name, through: { code, group, unit, used, budget, set, holderBudget } }): BudgetRow => ({
    code,
    group,
    words: `${titleOf(code) ?? code} (${group}) through ${fitName(name, NAME_ROOM)}`,
    unit,
    budget,
    used,
    refused: 0,
    usage: useWords(unit, used, budget),
    after: `${unit} a day`,
    ...(set ? {} : { note: throughNote(holderBudget) }),
    min: MIN_DAILY_BUDGET,
    max: MAX_DAILY_BUDGET
  }))
}

/** What a request to change a site's figure names: the metered group, and a whole daily budget, never no limit. */
export interface ThroughChange {
  readonly code: string
  readonly group: string
  readonly dailyBudget: number
}

/**
 * The change a page's request asks for, or null when any field is not what it should be: the field checks of `budgetChangeOf`, and a number is the only
 * budget (an empty box is no limit there and nothing here). The request names no site's integration, and the site is the one the page is asking about.
 */
export function throughChangeOf (request: { readonly code?: unknown, readonly group?: unknown, readonly dailyBudget?: unknown }): ThroughChange | null {
  const change = budgetChangeOf(request)
  return change === null || change.dailyBudget === NO_DAILY_LIMIT ? null : { code: change.code, group: change.group, dailyBudget: change.dailyBudget }
}

/** What Settings does with a site's figures for the integrations that spend for it: read its lines, and set one. */
export interface ThroughSettings {
  /** The lines of a site, in the order of the integrations that answer it; none for a site no integration that spends answers for. */
  readonly rowsFor: (site: string) => readonly BudgetRow[]
  /** Whether the figure was set: false for a metered group no line of the site is drawn for, and when the broker refuses. */
  readonly set: (site: string, change: ThroughChange) => boolean
}

/**
 * The settings over the broker's figures. `answerers` finds the integrations that answer what the site holds. The broker is read at each call,
 * because it is published after the pages start; until it is, a site has no lines and nothing is changed. A change is made only for a metered group a
 * line is drawn for, so a request cannot put a figure on a group nothing spends for the site.
 */
export function throughSettings (broker: () => { readonly use: Pick<BrokerUseMethods, 'budgets'> } | undefined, titleOf: (code: string) => string | undefined, answerers: (site: string) => readonly Answerer[]): ThroughSettings {
  const rowsFor = (site: string): readonly BudgetRow[] => {
    try {
      const use = broker()?.use
      if (use === undefined) return []
      return throughRowsOf(answerers(site).flatMap(({ principal, name }) => use.budgets.through(site, principal).map((through) => ({ name, through }))), titleOf)
    } catch (error) {
      console.error('[budgets] a site\'s use through an integration could not be read:', error)
      return []
    }
  }
  return {
    rowsFor,
    set: (site, { code, group, dailyBudget }) => rowsFor(site).some((row) => row.code === code && row.group === group) && (broker()?.use.budgets.changeThrough(site, code, group, dailyBudget) ?? false)
  }
}
