// One metered group a holder has been granted, as the Web3sites section of Settings and an integration's page both draw it: what it is,
// today's use against its daily budget, the calls refused, and a number the person changes with Set. The words and the bounds come
// from main (`BudgetRow`); the page decides nothing, and a number that is not a whole one inside the bounds is never sent.
import type { BudgetRow } from '../../../main/standards/budget-rows.js'
import { h } from './dom.js'

export interface BudgetControlOptions {
  /** Sends the number. The page asks main, then reads the rows again, so the row shows the budget main holds. */
  readonly set: (value: number) => void
  /** Marks a control so the keyboard comes back to it when the page is drawn again. */
  readonly mark: (control: HTMLElement, part: 'input' | 'set') => void
  /** A request is under way: Set waits for main's answer. */
  readonly busy?: boolean
  /** What could not be done the last time, in words. */
  readonly problem?: string
}

const grouped = (value: number): string => value.toLocaleString('en-US')

/** The whole number typed, thousands separators and spaces ignored; null for text that is no whole number or lies outside the row's bounds. */
export function typedBudget (row: Pick<BudgetRow, 'min' | 'max'>, text: string): number | null {
  const digits = text.replace(/[\s,'’]/gu, '')
  if (!/^\d{1,15}$/u.test(digits)) return null
  const value = Number(digits)
  return value >= row.min && value <= row.max ? value : null
}

/** What a box that holds something else says. */
export const budgetBoundsWords = (row: Pick<BudgetRow, 'min' | 'max'>): string => `Enter a whole number from ${grouped(row.min)} to ${grouped(row.max)}.`

export function budgetItem (row: BudgetRow, options: BudgetControlOptions): HTMLElement {
  const input = h('input', { type: 'text', className: 'budget-input', value: grouped(row.budget), maxLength: 18, disabled: options.busy === true })
  input.setAttribute('inputmode', 'numeric')
  input.setAttribute('autocomplete', 'off')
  input.setAttribute('aria-label', `Daily limit of ${row.words}, in ${row.unit}`)
  const hint = h('span', { className: 'budget-hint problem', role: 'alert', hidden: true, textContent: budgetBoundsWords(row) })
  const set = h('button', { className: 'btn small', type: 'button', textContent: 'Set', disabled: true })
  set.setAttribute('aria-label', `Set the daily limit of ${row.words}`)
  options.mark(input, 'input')
  options.mark(set, 'set')
  const typed = (): number | null => typedBudget(row, input.value)
  const refresh = (): void => {
    const value = typed()
    const wrong = input.value.trim() !== '' && value === null
    input.setAttribute('aria-invalid', String(wrong))
    hint.hidden = !wrong
    set.disabled = options.busy === true || value === null || value === row.budget
  }
  const commit = (): void => {
    const value = typed()
    if (value === null || value === row.budget || options.busy === true) return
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
    h('span', { className: 'budget-text' },
      h('span', { className: 'budget-words', textContent: row.words }),
      h('span', { className: 'budget-use muted', textContent: row.usage }),
      row.refusedWords === undefined ? null : h('span', { className: 'budget-refused problem', role: 'status', textContent: row.refusedWords }),
      options.problem === undefined ? null : h('span', { className: 'budget-problem problem', role: 'alert', textContent: options.problem })),
    h('span', { className: 'budget-set' },
      h('span', { className: 'budget-before muted', textContent: 'Up to' }), input, h('span', { className: 'budget-after muted', textContent: row.after }), set),
    hint)
}
