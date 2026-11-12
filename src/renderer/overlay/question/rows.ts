// The parts of the question panel that are not its words or buttons: the chip that says a row's risk, the asker's
// score badge, the fact lines and the pick-one list. Everything here is drawn from what main sent; none of it can be
// set by the page being asked about.
import { h } from '../../pages/shared/dom.js'
import { EMPTY_BOX, groupedNumber, typedOrEmpty, wholeNumberWords } from '../../pages/shared/whole-number.js'
import { stopIcon } from '../../pages/shared/icons.js'
import { markChips } from '../../pages/shared/integration-mark-view.js'
import { withQualifier } from '../../pages/shared/provider-name-view.js'
import { isWarningLine } from '../../../trust/warning-words.js'
import { badgeName, paintAddedMark, paintMark, paintShield, web3Shield } from '../../web3-shield.js'
import type { QuestionAmount, QuestionBadge, QuestionOption, RiskLevel } from '../../../main/shell/question/question-rows.js'

const RISK_WORD: Readonly<Record<RiskLevel, string>> = { low: 'Low', medium: 'Medium', high: 'High', severe: 'Severe' }

/** The chip at a row's right edge. Four levels, none of them green; severe wears a stop icon so it is not told from high by colour alone. */
export function riskChip (risk: RiskLevel): HTMLElement {
  const chip = h('span', { className: 'q-chip', title: `${RISK_WORD[risk]} risk` }, risk === 'severe' ? stopIcon() : null, RISK_WORD[risk])
  chip.dataset['risk'] = risk
  chip.setAttribute('aria-label', `${RISK_WORD[risk]} risk`)
  return chip
}

/** The only `data:` URLs the title's image is set from: the shape main's `ICON_URL` (`question-spec.ts`) lets through, checked again here. */
const ICON_URL = /^data:image\/(?:png|webp|x-icon|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/

/** The image beside the title of a question about one thing, or nothing when main sent none or the image will not load. */
export function titleIcon (url: string | undefined): HTMLImageElement | undefined {
  if (url === undefined || !ICON_URL.test(url)) return undefined
  const image = h('img', { className: 'q-icon', src: url, alt: '', draggable: false })
  image.setAttribute('aria-hidden', 'true')
  image.addEventListener('error', () => { image.remove() }, { once: true })
  return image
}

/** What the badge says: `L4 · Attila`, `L2` for a level nobody judged, `Not rated`. */
export function badgeText (badge: QuestionBadge): string {
  if (badge.level === null) return 'Not rated'
  return badge.by === undefined ? `L${String(badge.level)}` : `L${String(badge.level)} · ${badge.by}`
}

/**
 * The asker's Web3 Score beside the origin: the shield in its level's colour, then the words. When the provider that judged
 * the asker draws its verdict in marks of its own, the graded mark in its look and the mark it added follow, as in the address bar.
 * An integration asker has the mark alone.
 */
export function scoreBadge (badge: QuestionBadge): HTMLElement {
  // An integration asker wears the mark its row in Settings wears: Web3, Web2.5, Web2, or Web? when no provider has judged it.
  if (badge.integration !== undefined) return h('span', { className: 'q-badge' }, ...markChips(badge.integration))
  const shield = web3Shield()
  paintShield(shield, badge.level)
  const element = h('span', { className: 'q-badge' }, shield, h('span', { className: 'q-badge-text' }, ...withQualifier(badgeText(badge))))
  element.setAttribute('aria-label', badgeName(badge.level, badge.by, badge.look))
  if (badge.level !== null && badge.look !== undefined) {
    const graded = h('span', { className: 'web3-mark small' })
    paintMark(graded, badge.level, false, false, false, badge.look)
    const added = h('span', { className: 'web3-mark small', hidden: true })
    paintAddedMark(added, badge.look)
    element.append(graded, added)
  }
  return element
}

/** Short lines under the message, written `Label: value`: the label is the dim part. A provider's warning is red, label and all. */
export function factLines (facts: readonly string[]): HTMLElement | undefined {
  if (facts.length === 0) return undefined
  return h('ul', { className: 'q-facts' }, ...facts.map((fact) => {
    if (isWarningLine(fact)) return h('li', { className: 'q-fact q-fact-warning' }, fact)
    const cut = fact.indexOf(': ')
    return cut < 1 ? h('li', { className: 'q-fact' }, fact) : h('li', { className: 'q-fact' }, h('span', { className: 'q-fact-label' }, `${fact.slice(0, cut)}: `), fact.slice(cut + 2))
  }))
}

/** A link under the facts that does something for the person without answering the question; the press goes to main, which decides what it does. */
export function linkRow (text: string, pressed: () => void): HTMLElement {
  return h('p', { className: 'q-link-row' }, h('button', { type: 'button', className: 'q-link', onclick: pressed }, text))
}

export interface OptionList {
  readonly element: HTMLElement
  /** The id of the entry now selected. */
  readonly selected: () => string
}

/**
 * Radio rows with exactly one selected, which Space, Enter or a click moves and the arrow keys walk. `picked` hears each
 * new choice, `locked` says a stray click should not count (the panel's first half second).
 */
export function optionList (options: readonly QuestionOption[], picked: (id: string) => void, locked: () => boolean): OptionList {
  let current = options.find((option) => option.selected === true)?.id ?? options[0]?.id ?? ''
  const rows = options.map((option) => {
    const row = h('button', { type: 'button', className: 'q-option' },
      h('span', { className: 'q-radio' }),
      h('span', { className: 'q-option-text' }, h('span', { className: 'q-option-message' }, option.message), option.detail === undefined ? null : h('span', { className: 'q-option-detail' }, option.detail)),
      option.score !== undefined ? scoreBadge({ level: option.score }) : option.tag === undefined ? null : h('span', { className: 'q-option-tag' }, option.tag))
    row.setAttribute('role', 'radio')
    row.dataset['option'] = option.id
    return row
  })
  const element = h('div', { className: 'q-options' }, ...rows)
  element.setAttribute('role', 'radiogroup')
  const paint = (): void => {
    for (const row of rows) {
      const on = row.dataset['option'] === current
      row.classList.toggle('on', on)
      row.setAttribute('aria-checked', String(on))
      row.tabIndex = on ? 0 : -1
    }
  }
  const choose = (id: string, focus: boolean): void => {
    if (locked() || id === current) { if (focus) rows.find((row) => row.dataset['option'] === id)?.focus(); return }
    current = id
    paint()
    if (focus) rows.find((row) => row.dataset['option'] === id)?.focus()
    picked(id)
  }
  rows.forEach((row, index) => {
    row.addEventListener('click', () => { choose(row.dataset['option'] ?? current, false) })
    row.addEventListener('keydown', (event) => {
      const step = event.key === 'ArrowDown' || event.key === 'ArrowRight' ? 1 : event.key === 'ArrowUp' || event.key === 'ArrowLeft' ? -1 : 0
      if (step === 0) return
      event.preventDefault()
      const next = rows[(index + step + rows.length) % rows.length]
      if (next !== undefined) choose(next.dataset['option'] ?? current, true)
    })
  })
  paint()
  return { element, selected: () => current }
}

export interface AmountControl {
  readonly element: HTMLElement
  /** The number in the box, kept inside the bounds: a number outside them is put back to the nearest value the row allows. Null for an empty box on a row that says what empty means. Text that is no whole number leaves the last number and `problem` says so. */
  readonly value: () => number | null
  /** Why the box cannot be answered with now, in words: it is on and holds text that is no whole number. Undefined when it holds a number, is empty on a row that allows it, or is switched off. */
  readonly problem: () => string | undefined
  /** Puts the keyboard in the box. */
  readonly focus: () => void
  readonly setEnabled: (on: boolean) => void
}

/**
 * The whole number typed, as `typedWholeNumber` reads it (the reading the Settings row shares); null when it is not one. An empty box is
 * `EMPTY_BOX` where `mayBeEmpty` says the row allows it, and no number anywhere else.
 */
export const typedAmount = (text: string, mayBeEmpty = false): number | typeof EMPTY_BOX | null => typedOrEmpty(text, mayBeEmpty)

/** A number in the bounds the row allows: the nearest end for one outside them; `EMPTY_BOX` for an empty box on a row that allows it; null for text that is no whole number, which is refused and never swapped for another. */
export function boundedAmount (amount: QuestionAmount, text: string): number | typeof EMPTY_BOX | null {
  const typed = typedAmount(text, amount.emptyWords !== undefined)
  return typed === null || typed === EMPTY_BOX ? typed : Math.min(amount.max, Math.max(amount.min, typed))
}

/** Why a button waits, when it does: any answer but the way out is held while a box that is on holds text that is no whole number. The way out is never held. */
export function heldBy (button: number, cancelId: number, problems: ReadonlyArray<string | undefined>): string | undefined {
  return button === cancelId ? undefined : problems.find((problem) => problem !== undefined)
}

/**
 * `before [number] after` for a row: a box for a whole number that is read back inside the row's bounds when the person leaves it or
 * presses Enter, and reported then. Text that is no whole number stays as typed and is marked, with the bounds in words under it, and the
 * panel answers nothing but the way out until it is fixed: the box is never put back to the number it had without the person seeing it. The
 * page never sees the box; main takes the number from the panel and checks it again. A row that says what an empty box means may be left
 * empty, and the box then shows those words and answers `null`.
 */
export function amountControl (amount: QuestionAmount, label: string, committed: (value: number | null) => void, changed: () => void): AmountControl {
  let current = amount.value
  let on = true
  const mayBeEmpty = amount.emptyWords !== undefined
  const input = h('input', { type: 'text', className: 'q-amount-input', value: current === null ? '' : groupedNumber(current), maxLength: 18 })
  input.setAttribute('inputmode', 'numeric')
  input.setAttribute('aria-label', label)
  input.setAttribute('autocomplete', 'off')
  if (amount.emptyWords !== undefined) input.setAttribute('placeholder', amount.emptyWords)
  const words = wholeNumberWords(amount.min, amount.max)
  const hint = h('span', { className: 'q-amount-problem', role: 'alert', hidden: true }, words)
  const problem = (): string | undefined => on && typedAmount(input.value, mayBeEmpty) === null ? words : undefined
  const mark = (): void => {
    const wrong = typedAmount(input.value, mayBeEmpty) === null
    input.setAttribute('aria-invalid', String(wrong))
    hint.hidden = !wrong
    changed()
  }
  const commit = (): void => {
    const next = boundedAmount(amount, input.value)
    if (next === null) {
      mark()
      return
    }
    const settled = next === EMPTY_BOX ? null : next
    input.value = settled === null ? '' : groupedNumber(settled)
    mark()
    if (settled === current) return
    current = settled
    committed(settled)
  }
  input.addEventListener('input', mark)
  input.addEventListener('change', commit)
  input.addEventListener('blur', commit)
  input.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter') return
    event.preventDefault()
    commit()
  })
  const element = h('label', { className: 'q-amount' }, amount.before === '' ? null : h('span', { className: 'q-amount-before' }, amount.before), input, amount.after === '' ? null : h('span', { className: 'q-amount-after' }, amount.after), hint)
  return {
    element,
    value: () => { commit(); return current },
    problem,
    focus: () => { input.focus() },
    setEnabled: (state) => {
      on = state
      input.disabled = !state
      element.classList.toggle('off', !state)
      changed()
    }
  }
}
