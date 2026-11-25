import type { BringsRow, CodeUseRow, ExclusiveRow } from '../../main/permissions/site-uses.js'
import type { SiteInfo } from '../../main/permissions/site-info.js'
import { h } from '../pages/shared/dom.js'
import { budgetItem, budgetText } from '../pages/shared/budget-row.js'
import { backIcon } from './icons.js'
import { CHANGE_LABEL, chosenRow, createSwitch, useRow } from '../pages/shared/grant-rows.js'
import { renderWalletSection } from './wallet-view.js'
import { accountSwitchLabel, accountWords, ADD_LABEL, ADDED_LABEL, addedLabel, addLabel, BRINGS_HEADING, budgetKeyOf, budgetShown, CHOSEN_HEADING, NOT_IN_PRIVATE, ON_THE_FLY_WORDS, ONCE_BUDGET_WORDS, OPEN_LABEL, openLabel, switchLabel, USES_EMPTY, USES_INTRO, USES_TITLE } from './uses-model.js'

// The Uses page of the site-info popup: a switch for each group of a standard code the site holds, under a metered group the
// day's use against its daily limit with a box to change it, and below them what the browser chose for the site that is not a
// switch, each with the page that changes it, and the integrations the site brings that the browser does not have, each with a
// button that starts the install. A switch applies at once; a row switched off stays listed, off, until the popup closes. The
// limit is the row of Settings (`../pages/shared/budget-row.ts`), so its words are main's. The words are `uses-model.ts`'s and the rows are main's.

export interface UsesPageCallbacks {
  readonly onBack: () => void
  readonly onToggle: (row: CodeUseRow, next: boolean) => void
  /** A new daily limit typed into the box of a metered row: a whole number inside the row's bounds, never a cleared box. */
  readonly onBudget: (row: CodeUseRow, value: number) => void
  readonly onChange: (page: ExclusiveRow['page']) => void
  /** The Change link of an address row: the wallet code whose address page is to open. */
  readonly onChangeAddress: (code: string) => void
  readonly onAdd: (row: BringsRow) => void
  /** The Open link of an added row: its card in Integrations. */
  readonly onOpen: (row: BringsRow) => void
  /** The switch of the account a row's integration was let use: off takes the grant back. */
  readonly onAccountOff: (row: BringsRow) => void
}

/** Why the last Add to browser did not add, for the row it was pressed on. */
export interface AddNotice {
  readonly id: string
  readonly words: string
}

/** The limit being changed, or the one main did not change: the row it is about (`budgetKeyOf`), and the words when it failed. */
export interface BudgetState {
  readonly key: string
  readonly busy: boolean
  readonly words?: string
}

const rowKey = (row: CodeUseRow): string => `use:${row.code}:${row.group}`

function span (className: string, text: string): HTMLElement {
  const el = document.createElement('span')
  el.className = className
  el.textContent = text
  return el
}

/** The day's use of a metered row, with a box to change the limit, or the use alone for a group given only this time. */
function renderBudget (row: CodeUseRow, onBudget: UsesPageCallbacks['onBudget'], state: BudgetState | undefined): HTMLElement | null {
  const shown = budgetShown(row)
  const budget = row.budget
  if (shown === undefined || budget === undefined) return null
  const mine = state?.key === budgetKeyOf(row) ? state : undefined
  const item = shown === 'use'
    ? h('li', { className: 'budget' }, budgetText(budget, { compact: true, note: ONCE_BUDGET_WORDS }))
    : budgetItem(budget, {
      compact: true,
      busy: mine?.busy === true,
      ...(mine?.words === undefined ? {} : { problem: mine.words }),
      set: (value) => { if (value !== null) onBudget(row, value) },
      mark: (control, part) => { control.dataset['focusKey'] = `budget:${budgetKeyOf(row)}:${part}` }
    })
  return h('ul', { className: 'budgets use-budget' }, item)
}

function renderUseRow (row: CodeUseRow, index: number, callbacks: Pick<UsesPageCallbacks, 'onToggle' | 'onBudget'>, state: BudgetState | undefined): HTMLElement {
  const toggle = createSwitch(row.on, false, (next) => { callbacks.onToggle(row, next) })
  toggle.dataset['focusKey'] = rowKey(row)
  toggle.setAttribute('aria-label', switchLabel(row))
  return useRow({
    code: row.code,
    group: row.group,
    icon: row.icon,
    words: row.words,
    wordsId: `use-words-${String(index)}`,
    ...(row.detail === undefined ? {} : { detail: row.detail }),
    tag: row.tag,
    provider: row.provider,
    on: row.on,
    once: row.duration === 'this-time',
    risk: row.risk,
    // A grant of a standard switched off in Settings is drawn as a row that serves nothing, with the reason under it; its switch still takes the grant back.
    ...(row.standardOff === true ? { standardOff: true as const } : {})
  }, toggle, renderBudget(row, callbacks.onBudget, state))
}

function renderChosenRow (row: ExclusiveRow, onChange: UsesPageCallbacks['onChange']): HTMLElement {
  return chosenRow({
    id: row.id,
    label: row.label,
    value: row.value,
    change: {
      words: CHANGE_LABEL,
      label: `${CHANGE_LABEL} ${row.label.toLowerCase()}`,
      onPress: () => { onChange(row.page) },
      mark: (link) => { link.dataset['focusKey'] = `chosen:${row.id}` }
    }
  })
}

function renderBringsRow (row: BringsRow, callbacks: Pick<UsesPageCallbacks, 'onAdd' | 'onOpen' | 'onAccountOff'>): HTMLElement {
  const li = document.createElement('li')
  li.className = 'row brings-row'
  li.dataset['integration'] = row.id
  const text = document.createElement('span')
  text.className = 'brings-text'
  const head = document.createElement('span')
  head.className = 'brings-head'
  // A row the site lets run for itself says which code it answers and where it runs, in place of the kind of integration.
  if (row.onTheFly === undefined) head.append(span('brings-name', row.name), span('brings-type', ` · ${row.typeWords}`))
  else head.append(span('brings-name', row.name), span('brings-type', ` · ${row.onTheFly.code}`), span('brings-scope', ` · ${ON_THE_FLY_WORDS}`))
  text.append(head)
  const account = row.onTheFly?.account
  if (account !== undefined) {
    const uses = document.createElement('span')
    uses.className = 'brings-account'
    uses.append(span('brings-account-words', accountWords(account)))
    text.append(uses)
  }
  if (row.held !== undefined) text.append(span('brings-held', row.held))
  li.append(text)
  if (account !== undefined) {
    const toggle = createSwitch(true, false, () => { callbacks.onAccountOff(row) })
    toggle.dataset['focusKey'] = `brings-account:${row.id}`
    toggle.setAttribute('aria-label', accountSwitchLabel(row.name, account))
    li.append(toggle)
  }
  if (row.added === true) {
    // In the browser already: the button gives way to a mark that cannot be pressed, and a link to the card.
    const added = document.createElement('button')
    added.type = 'button'
    added.className = 'btn-secondary brings-add brings-added'
    added.disabled = true
    added.textContent = ADDED_LABEL
    added.setAttribute('aria-label', addedLabel(row))
    const open = document.createElement('button')
    open.type = 'button'
    open.className = 'link-button brings-open'
    open.dataset['focusKey'] = `brings-open:${row.id}`
    open.textContent = OPEN_LABEL
    open.setAttribute('aria-label', openLabel(row))
    open.addEventListener('click', () => { callbacks.onOpen(row) })
    li.append(added, open)
  } else if (row.addable) {
    const add = document.createElement('button')
    add.type = 'button'
    add.className = 'btn-secondary brings-add'
    add.dataset['focusKey'] = `brings:${row.id}`
    add.textContent = ADD_LABEL
    add.setAttribute('aria-label', addLabel(row))
    add.addEventListener('click', () => { callbacks.onAdd(row) })
    li.append(add)
  } else {
    li.append(span('brings-private', NOT_IN_PRIVATE))
  }
  return li
}

/** Draws the page. The element that held the keyboard is given it again after the redraw. */
export function renderUsesPage (container: HTMLElement, info: SiteInfo, callbacks: UsesPageCallbacks, notice?: AddNotice, budget?: BudgetState): void {
  const held = document.activeElement instanceof HTMLElement && container.contains(document.activeElement) ? document.activeElement.dataset['focusKey'] : undefined
  container.replaceChildren()

  const backRow = document.createElement('button')
  backRow.type = 'button'
  backRow.className = 'back-row'
  backRow.dataset['focusKey'] = 'back'
  backRow.append(backIcon(), span('back-label', USES_TITLE))
  backRow.addEventListener('click', callbacks.onBack)
  container.append(backRow)

  if (info.uses.length === 0) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.id = 'uses-empty'
    empty.textContent = USES_EMPTY
    container.append(empty)
  } else {
    const intro = document.createElement('p')
    intro.className = 'uses-intro'
    intro.textContent = USES_INTRO
    const list = document.createElement('ul')
    list.className = 'row-list'
    list.id = 'uses-list'
    list.append(...info.uses.map((row, index) => renderUseRow(row, index, callbacks, budget)))
    container.append(intro, list)
  }

  container.append(...renderWalletSection(info.wallet, callbacks.onChangeAddress))

  if (info.chosen.length > 0) {
    const heading = document.createElement('p')
    heading.className = 'section-heading'
    heading.textContent = CHOSEN_HEADING
    const list = document.createElement('ul')
    list.className = 'row-list'
    list.id = 'chosen-list'
    list.append(...info.chosen.map((row) => renderChosenRow(row, callbacks.onChange)))
    container.append(document.createElement('hr'), heading, list)
  }

  if (info.brings !== undefined && info.brings.length > 0) {
    const heading = document.createElement('p')
    heading.className = 'section-heading'
    heading.textContent = BRINGS_HEADING
    const list = document.createElement('ul')
    list.className = 'row-list'
    list.id = 'brings-list'
    list.append(...info.brings.map((row) => renderBringsRow(row, callbacks)))
    container.append(document.createElement('hr'), heading, list)
    if (notice !== undefined) {
      const failed = document.createElement('p')
      failed.className = 'brings-notice'
      failed.id = 'brings-notice'
      failed.setAttribute('role', 'alert')
      failed.textContent = notice.words
      container.append(failed)
    }
  }

  const target = [...container.querySelectorAll<HTMLElement>('[data-focus-key]')].find((el) => el.dataset['focusKey'] === held)
  queueMicrotask(() => { target?.focus() })
}
