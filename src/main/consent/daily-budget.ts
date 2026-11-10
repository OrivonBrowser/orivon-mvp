// The daily budget a question proposes for a metered group, and the words and the row it is asked in. The budget itself is the broker's
// (`../../broker/grants/code-grant-storage.ts` holds the default a grant gets unasked and the bounds a number must be inside); this file
// says what the question starts from for each kind of holder, and which number an answer may carry. Pure.
import { fail } from '../../broker/errors.js'
import { DEFAULT_DAILY_BUDGET, MAX_DAILY_BUDGET, MIN_DAILY_BUDGET, isDailyBudget, unaskedShareOf } from '../../broker/grants/code-grant-storage.js'
import type { DailyBudget } from '../../broker/grants/code-grant-storage.js'
import type { QuestionAmount } from '../shell/question/question-rows.js'

/** Who a budget is asked for: a Web3site, an integration it brings or one the person adds, an extension, or the AI agent. */
export type BudgetHolder = 'site' | 'integration' | 'extension' | 'ai-agent'

/**
 * What the question for a metered group starts from, by who holds the grant. Every kind starts from the broker's default. An AI agent
 * spends on its own initiative rather than on a page's, and its default is *provisional*: the owner's call, kept at the default
 * until told; what would settle it is how much a day of the agent's tasks spends in practice tests.
 */
export const DEFAULT_BUDGET_BY_HOLDER: Readonly<Record<BudgetHolder, number>> = {
  site: DEFAULT_DAILY_BUDGET,
  integration: DEFAULT_DAILY_BUDGET,
  extension: DEFAULT_DAILY_BUDGET,
  'ai-agent': DEFAULT_DAILY_BUDGET
}

/** The most a box may say after the number: `question-spec.ts` cuts what is longer. */
const AMOUNT_WORDS = 40

/** The number grouped in threes, the way the row writes it: `200,000`. */
export const groupedNumber = (value: number): string => value.toLocaleString('en-US')

/** What a budget comes to, in words: `up to 200,000 tokens a day`. */
export const budgetWords = (unit: string, budget: number): string => `up to ${groupedNumber(budget)} ${unit} a day`

/** How far into the day a holder is of its budget, in words: `12,000 of 200,000 tokens used today`. */
export const useWords = (unit: string, used: number, budget: number | null): string =>
  budget === null ? `${groupedNumber(used)} ${unit} used today` : `${groupedNumber(used)} of ${groupedNumber(budget)} ${unit} used today`

/** The line that says calls were refused today, or nothing when none was. */
export const refusedWords = (refused: number): string | undefined =>
  refused === 0 ? undefined : `${groupedNumber(refused)} ${refused === 1 ? 'call' : 'calls'} refused today for the limit`

/** The row's number: the starting budget of the holder, the bounds every budget has, and the words around the box. */
export function budgetAmount (unit: string, holder: BudgetHolder): QuestionAmount {
  return { value: DEFAULT_BUDGET_BY_HOLDER[holder], min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: `${unit} a day` }
}

/** The words after the box of a figure: the unit and the integration by its name, the name cut (with an ellipsis) to fit what a box may say. */
export function throughWords (unit: string, name: string): string {
  const lead = `${unit} a day through `
  const room = AMOUNT_WORDS - [...lead].length
  const letters = [...name]
  const fitted = letters.length <= room ? name : `${letters.slice(0, Math.max(0, room - 1)).join('').trimEnd()}\u2026`
  return `${lead}${fitted}`
}

/**
 * The row's number for what a site may use of a metered group through the integration that answers it: it starts from what a site not asked is
 * held to, so allowing without touching the box changes nothing, and has the bounds every budget has.
 */
export function throughAmount (unit: string, holderBudget: DailyBudget, name: string): QuestionAmount {
  return { value: unaskedShareOf(holderBudget), min: MIN_DAILY_BUDGET, max: MAX_DAILY_BUDGET, before: 'Up to', after: throughWords(unit, name) }
}

/**
 * The budget a question's answer gives a metered row: the number the panel settled for it, which has to be a daily budget. Undefined for a
 * row that was not asked one (it gets the browser's default); throws for a number that is not one, so the answer is refused as a whole and nothing is recorded.
 */
export function budgetOf (amounts: Readonly<Record<string, number>> | undefined, choiceId: string): number | undefined {
  if (amounts === undefined || !Object.hasOwn(amounts, choiceId)) return undefined
  const value = amounts[choiceId]
  if (!isDailyBudget(value)) throw fail('closed', 'the question was closed without an answer')
  return value
}
