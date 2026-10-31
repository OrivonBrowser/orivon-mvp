import type { WalletUseRow } from '../../main/wallet/site-wallet.js'
import { backIcon } from './icons.js'
import { wireRadioKeys } from './radios.js'
import { ADDRESS_INTRO, ADDRESS_UNAVAILABLE, addressTitle, changeLabel, groupRadios, LISTS_HEADING, listRadios, WALLET_CHANGE_LABEL, WALLET_HEADING, walletMeta } from './wallet-model.js'
import type { AddressRadio } from './wallet-model.js'

// The wallet's part of the site-info popup: an address row for each wallet code the site holds, on the Uses page, and the page one
// row's Change link opens, where the person picks the main address or an address of its own and, when more than one list is on, the
// list it comes from. A radio applies at once. The rows are main's; a pick names a word and a list id, never a group or an origin.

export interface AddressPageCallbacks {
  readonly onBack: () => void
  /** The main address or an address of its own was picked for `code`. */
  readonly onMode: (code: string, mode: 'main' | 'separate') => void
  /** A list was picked for `code`. */
  readonly onList: (code: string, listId: string) => void
}

function span (className: string, text: string): HTMLElement {
  const el = document.createElement('span')
  el.className = className
  el.textContent = text
  return el
}

function renderWalletRow (row: WalletUseRow, onChange: (code: string) => void): HTMLElement {
  const li = document.createElement('li')
  li.className = 'row wallet-row'
  li.dataset['code'] = row.code
  const text = document.createElement('span')
  text.className = 'wallet-text'
  const head = document.createElement('span')
  head.className = 'wallet-head'
  const address = span('wallet-address', row.address)
  address.title = row.full
  head.append(span('wallet-title', `${row.title}: `), address)
  text.append(head, span('wallet-meta', walletMeta(row)))
  const change = document.createElement('button')
  change.type = 'button'
  change.className = 'link-button'
  change.dataset['focusKey'] = `wallet:${row.code}`
  change.textContent = WALLET_CHANGE_LABEL
  change.setAttribute('aria-label', changeLabel(row))
  change.addEventListener('click', () => { onChange(row.code) })
  li.append(text, change)
  return li
}

/** The address rows of the Uses page, with their heading; nothing for a site that holds no wallet code. */
export function renderWalletSection (rows: readonly WalletUseRow[] | undefined, onChange: (code: string) => void): HTMLElement[] {
  if (rows === undefined || rows.length === 0) return []
  const heading = document.createElement('p')
  heading.className = 'section-heading'
  heading.textContent = WALLET_HEADING
  const list = document.createElement('ul')
  list.className = 'row-list'
  list.id = 'wallet-list'
  list.append(...rows.map((row) => renderWalletRow(row, onChange)))
  return [document.createElement('hr'), heading, list]
}

function renderRadio (radio: AddressRadio, tabStop: boolean, focusKey: string, onChoose: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'radio-row'
  button.setAttribute('role', 'radio')
  button.setAttribute('aria-checked', String(radio.checked))
  button.dataset['focusKey'] = focusKey
  button.dataset['choice'] = radio.id
  button.tabIndex = tabStop ? 0 : -1
  const dot = document.createElement('span')
  dot.className = 'radio-dot'
  const text = document.createElement('span')
  text.className = 'radio-text'
  text.append(span('radio-label', radio.label))
  if (radio.detail !== undefined) text.append(span('radio-detail', radio.detail))
  button.append(dot, text)
  button.addEventListener('click', onChoose)
  return button
}

function renderRadioGroup (id: string, label: string, radios: readonly AddressRadio[], onChoose: (radio: AddressRadio) => void): HTMLElement {
  const lit = Math.max(0, radios.findIndex((radio) => radio.checked))
  const group = document.createElement('div')
  group.className = 'radio-group'
  group.id = id
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', label)
  const buttons = radios.map((radio, index) => renderRadio(radio, index === lit, `${id}:${radio.id}`, () => { onChoose(radio) }))
  group.append(...buttons)
  wireRadioKeys(group, buttons)
  return group
}

/**
 * Draws the page that changes one code's address. The element that held the keyboard is given it again after the redraw;
 * `focusChecked` puts it on the lit address radio instead, for the first drawing after the page opened.
 */
export function renderAddressPage (container: HTMLElement, row: WalletUseRow | undefined, callbacks: AddressPageCallbacks, focusChecked: boolean): void {
  const held = document.activeElement instanceof HTMLElement && container.contains(document.activeElement) ? document.activeElement.dataset['focusKey'] : undefined
  container.replaceChildren()

  const backRow = document.createElement('button')
  backRow.type = 'button'
  backRow.className = 'back-row'
  backRow.dataset['focusKey'] = 'back'
  backRow.append(backIcon(), span('back-label', addressTitle(row)))
  backRow.addEventListener('click', callbacks.onBack)
  container.append(backRow)

  if (row === undefined) {
    const empty = document.createElement('p')
    empty.className = 'empty-state'
    empty.textContent = ADDRESS_UNAVAILABLE
    container.append(empty)
    return
  }

  const intro = document.createElement('p')
  intro.className = 'uses-intro'
  intro.textContent = `${row.title}. ${ADDRESS_INTRO}`
  container.append(intro, renderRadioGroup('address-mode', addressTitle(row), groupRadios(row), (radio) => {
    if (!radio.checked) callbacks.onMode(row.code, radio.id === 'separate' ? 'separate' : 'main')
  }))

  const lists = listRadios(row)
  if (lists.length > 0) {
    const heading = document.createElement('p')
    heading.className = 'section-heading'
    heading.textContent = LISTS_HEADING
    container.append(document.createElement('hr'), heading, renderRadioGroup('address-list', LISTS_HEADING, lists, (radio) => {
      if (!radio.checked) callbacks.onList(row.code, radio.id)
    }))
  }

  const lit = container.querySelector<HTMLElement>('#address-mode [aria-checked="true"]')
  const target = focusChecked ? lit : [...container.querySelectorAll<HTMLElement>('[data-focus-key]')].find((el) => el.dataset['focusKey'] === held)
  queueMicrotask(() => { target?.focus() })
}
