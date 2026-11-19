// The daily budget a question proposes for a metered group, and the words and the row it is asked in. The budget itself is the broker's
// (`../../broker/grants/code-grant-storage.ts` holds the default a grant gets unasked and the bounds a number must be inside); this file
// says what the question starts from for each kind of holder, and which number an answer may carry. Pure.
import { fail } from '../../broker/errors.js'
import { MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, NO_DAILY_LIMIT, defaultBudgetOfKind, isDailyBudget, unaskedShareOf } from '../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { QuestionAmount } from '../shell/question/question-rows.js'

/** Who a budget is asked for: a Web3site, an integration (the AI agent that comes with the browser and one a site offers included), or an extension. */
export type BudgetHolder = 'site' | 'integration' | 'extension'

/**
 * What the question for a metered group starts from, by who holds the grant: the default of the holder's kind (`defaultBudgetOfKind`, the one
 * the broker gives a grant that names none). An integration has no limit until the person sets one, so its box starts empty.
 */
export const DEFAULT_BUDGET_BY_HOLDER: Readonly<Record<BudgetHolder, DailyBudget>> = {
  site: defaultBudgetOfKind('site'),
  integration: defaultBudgetOfKind('integration'),
  extension: defaultBudgetOfKind('extension')
}

/** What an empty box means, in the words it shows. */
export const NO_LIMIT_WORDS = 'No limit'

/** The most a box may say after the number: `question-spec.ts` cuts what is longer. */
const AMOUNT_WORDS = 40

/** The number grouped in threes, the way the row writes it: `200,000`. */
export const groupedNumber = (value: number): string => value.toLocaleString('en-US')

/** What a budget comes to, in words: `up to 200,000 tokens a day`. */
export const budgetWords = (unit: string, budget: number): string => `up to ${groupedNumber(budget)} ${unit} a day`

/** How far into the day a holder is of its budget, in words: `12,000 of 200,000 tokens used today`, or `12,000 tokens used today (no limit)`. */
export const useWords = (unit: string, used: number, budget: DailyBudget | null): string => {
  if (budget === null) return `${groupedNumber(used)} ${unit} used today`
  return budget === NO_DAILY_LIMIT ? `${groupedNumber(used)} ${unit} used today (no limit)` : `${groupedNumber(used)} of ${groupedNumber(budget)} ${unit} used today`
}

/** The line that says calls were refused today, or nothing when none was. */
export const refusedWords = (refused: number): string | undefined =>
  refused === 0 ? undefined : `${groupedNumber(refused)} ${refused === 1 ? 'call' : 'calls'} refused today for the limit`

/** The words after the box of a row that may be left empty: the unit, and what empty means. */
export const emptyMeansWords = (unit: string): string => `${unit} a day (empty means no limit)`

/**
 * The row's number: the starting budget of the holder, the bounds every budget has, and the words around the box. For a holder with no
 * limit by default (an integration) the box starts empty and the row says what empty means; for any other holder it starts at its number and an empty box is no answer.
 */
export function budgetAmount (unit: string, holder: BudgetHolder): QuestionAmount {
  const start = DEFAULT_BUDGET_BY_HOLDER[holder]
  if (start === NO_DAILY_LIMIT) return { value: null, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: emptyMeansWords(unit), emptyWords: NO_LIMIT_WORDS }
  return { value: start, min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: `${unit} a day` }
}

/** An integration's name as the lines about a figure write it: whole when it fits `room` letters, else cut with an ellipsis in the last of them. */
export function fitName (name: string, room: number): string {
  const letters = [...name]
  return letters.length <= room ? name : `${letters.slice(0, Math.max(0, room - 1)).join('').trimEnd()}\u2026`
}

/** The room the name of an integration has in a line of its own (`fitName`): what the words after a box may say. */
export const NAME_ROOM = AMOUNT_WORDS

/** The words after the box of a figure: the unit and the integration by its name, the name cut (with an ellipsis) to fit what a box may say. */
export function throughWords (unit: string, name: string): string {
  const lead = `${unit} a day through `
  return `${lead}${fitName(name, AMOUNT_WORDS - [...lead].length)}`
}

/**
 * What a line of a site's use through an integration says of its figure when the person never set one: that none was set, and what the site is
 * held to instead, which is what `unaskedShareOf` makes of the integration's budget.
 */
export function throughNote (holderBudget: DailyBudget): string {
  return holderBudget === NO_DAILY_LIMIT
    ? 'You have not set a limit for this site, and the integration has none: it is held to half of the default daily limit.'
    : 'You have not set a limit for this site: it is held to half of the integration\'s daily limit.'
}

/**
 * The row's number for what a site may use of a metered group through the integration that answers it: it starts from what a site not asked is
 * held to, so allowing without touching the box changes nothing, and has the bounds every budget has.
 */
export function throughAmount (unit: string, holderBudget: DailyBudget, name: string): QuestionAmount {
  return { value: unaskedShareOf(holderBudget), min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: throughWords(unit, name) }
}

/**
 * The budget a question's answer gives a metered row: the number the panel settled for it, which has to be a daily budget, or no limit for
 * an empty box in a row that was asked with one (`mayBeEmpty`; anywhere else an empty box is refused). Undefined for a row that was not
 * asked one (it gets the default of its holder's kind); throws for a value that is neither, so the answer is refused as a whole and nothing is recorded.
 */
export function budgetOf (amounts: Readonly<Record<string, number | null>> | undefined, choiceId: string, mayBeEmpty = false): DailyBudget | undefined {
  if (amounts === undefined || !Object.hasOwn(amounts, choiceId)) return undefined
  const value = amounts[choiceId]
  if (value === null && mayBeEmpty) return NO_DAILY_LIMIT
  if (!isDailyBudget(value)) throw fail('closed', 'the question was closed without an answer')
  return value
}

/**
 * The figure a question's answer gives a row that stands for what a site may use of a metered group through an integration: a daily budget, and
 * never no limit, so an empty box is refused here as it is everywhere but the row that says what empty means. Undefined for a row that was not
 * asked one; throws as `budgetOf` does.
 */
export function throughFigureOf (amounts: Readonly<Record<string, number | null>> | undefined, choiceId: string): number | undefined {
  const value = budgetOf(amounts, choiceId)
  return typeof value === 'number' ? value : undefined
}

/**
 * The budget to record for a metered row of a question asked for `holder`: what `budgetOf` reads, except that an empty box in a holder whose default is no
 * limit records nothing, so the row keeps reading as the default and the person is not taken to have chosen it.
 */
export function askedBudget (holder: BudgetHolder, amounts: Readonly<Record<string, number | null>> | undefined, choiceId: string, mayBeEmpty = false): DailyBudget | undefined {
  const budget = budgetOf(amounts, choiceId, mayBeEmpty)
  return budget === NO_DAILY_LIMIT && DEFAULT_BUDGET_BY_HOLDER[holder] === NO_DAILY_LIMIT ? undefined : budget
}
