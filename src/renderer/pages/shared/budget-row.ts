// One metered group a holder has been granted, as the Web3sites section of Settings, an integration's page and the Uses page of the site-info
// popup all draw it: what it is, today's use against its daily budget, the calls refused, and a number the person changes with Set. The words
// and the bounds come from main (`BudgetRow`); the page decides nothing, and a number that is not a whole one inside the bounds is never sent.
import type { BudgetRow } from '../../../main/standards/budget-rows.js'
import { h } from './dom.js'
import { EMPTY_BOX, groupedNumber, typedOrEmpty, wholeNumberWords } from './whole-number.js'

export interface BudgetTextOptions {
  /** The row stands under words that already name the group (a row of the Uses page), so it does not say them again. */
  readonly compact?: boolean
  /** What could not be done the last time, in words. */
  readonly problem?: string
  /** A line of its own under the use, for a row that has something to say besides the numbers; main's own note on the row (`BudgetRow.note`) stands when the page gives none. */
  readonly note?: string
}

export interface BudgetControlOptions extends BudgetTextOptions {
  /** Sends the number, or null for a box cleared (no limit, only on a row that says what an empty box means). The page asks main, then reads the rows again, so the row shows the budget main holds. */
  readonly set: (value: number | null) => void
  /** Marks a control so the keyboard comes back to it when the page is drawn again. */
  readonly mark: (control: HTMLElement, part: 'input' | 'set') => void
  /** A request is under way: Set waits for main's answer. */
  readonly busy?: boolean
}

/**
 * The whole number typed (`typedOrEmpty`, the reading the question's box shares); null for text that is no whole number or lies outside the
 * row's bounds. An empty box is `EMPTY_BOX` on a row that says what an empty box means, and no number on any other.
 */
export function typedBudget (row: Pick<BudgetRow, 'min' | 'max' | 'emptyWords'>, text: string): number | typeof EMPTY_BOX | null {
  const value = typedOrEmpty(text, row.emptyWords !== undefined)
  if (value === EMPTY_BOX) return value
  return value !== null && value >= row.min && value <= row.max ? value : null
}

/** What a box that holds something else says. */
export const budgetBoundsWords = (row: Pick<BudgetRow, 'min' | 'max'>): string => wholeNumberWords(row.min, row.max)

/** What a row says before its box: the words of the group, the day's use, the calls refused, and why the last change did not happen. */
export function budgetText (row: BudgetRow, options: BudgetTextOptions = {}): HTMLElement {
  const note = options.note ?? row.note
  return h('span', { className: 'budget-text' },
    options.compact === true ? null : h('span', { className: 'budget-words', textContent: row.words }),
    h('span', { className: 'budget-use muted', textContent: row.usage }),
    row.refusedWords === undefined ? null : h('span', { className: 'budget-refused problem', role: 'status', textContent: row.refusedWords }),
    note === undefined ? null : h('span', { className: 'budget-note muted', textContent: note }),
    options.problem === undefined ? null : h('span', { className: 'budget-problem problem', role: 'alert', textContent: options.problem }))
}

export function budgetItem (row: BudgetRow, options: BudgetControlOptions): HTMLElement {
  const input = h('input', { type: 'text', className: 'budget-input', value: row.budget === null ? '' : groupedNumber(row.budget), maxLength: 18, disabled: options.busy === true })
  if (row.emptyWords !== undefined) input.setAttribute('placeholder', row.emptyWords)
  input.setAttribute('inputmode', 'numeric')
  input.setAttribute('autocomplete', 'off')
  input.setAttribute('aria-label', `Daily limit of ${row.words}, in ${row.unit}`)
  const hint = h('span', { className: 'budget-hint problem', role: 'alert', hidden: true, textContent: budgetBoundsWords(row) })
  const set = h('button', { className: 'btn small', type: 'button', textContent: 'Set', disabled: true })
  set.setAttribute('aria-label', `Set the daily limit of ${row.words}`)
  options.mark(input, 'input')
  options.mark(set, 'set')
  /** What the box holds as a budget: a number, null for an empty box that means no limit, undefined for anything else. */
  const typed = (): number | null | undefined => {
    const value = typedBudget(row, input.value)
    return value === EMPTY_BOX ? null : value ?? undefined
  }
  const refresh = (): void => {
    const value = typed()
    const wrong = input.value.trim() !== '' && value === undefined
    input.setAttribute('aria-invalid', String(wrong))
    hint.hidden = !wrong
    set.disabled = options.busy === true || value === undefined || value === row.budget
  }
  const commit = (): void => {
    const value = typed()
    if (value === undefined || value === row.budget || options.busy === true) return
    // A control that has taken its value and needs the page drawn again says so; a half-typed one holds the redraw.
    input.dataset['settled'] = 'true'
    options.set(value)
  }
  input.addEventListener('input', refresh)
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    commit()
  })
  set.addEventListener('click', commit)
  refresh()
  return h('li', { className: `budget${options.busy === true ? ' busy' : ''}` },
    budgetText(row, options),
    h('span', { className: 'budget-set' },
      h('span', { className: 'budget-before muted', textContent: 'Up to' }), input, h('span', { className: 'budget-after muted', textContent: row.after }), set),
    hint)
}
