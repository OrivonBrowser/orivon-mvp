import type { SiteInfo } from '../../main/permissions/site-info.js'
import type { SiteTrust } from '../../main/browsing/site-trust.js'
import { isRovingKey, rovingTarget } from '../chrome/roving.js'
import type { RovingKey } from '../chrome/roving.js'
import { backIcon } from './icons.js'
import { createSwitch } from './switch.js'
import { CROSS_CHECK_HELP, CROSS_CHECK_LABEL, hasSecondSource, introText, LOAD_FROM_TITLE, loadFromRadios, NO_SECOND_SOURCE, ORDER_LINK } from './loading-model.js'
import type { RadioModel } from './loading-model.js'

// The Load from page of the site-info popup: where this one site loads from (a radiogroup: the person's order, then one radio for each
// source that could load it) and whether a second source is compared. A radio applies at once. Arrow keys move between the radios and
// Space or Enter chooses, so a choice, which reloads the tab, is never made by passing over one. The words are `loading-model.ts`'s.

export interface LoadingPageCallbacks {
  readonly onBack: () => void
  /** A radio was chosen: its row, or null for the person's order. */
  readonly onChoose: (row: string | null) => void
  readonly onCrossCheck: (on: boolean) => void
  readonly onOpenOrder: () => void
}

/** Maps the vertical keys of a radiogroup onto the keys the row-of-controls helper moves by. */
function rovingKeyOf (key: string): RovingKey | undefined {
  const mapped = key === 'ArrowDown' ? 'ArrowRight' : key === 'ArrowUp' ? 'ArrowLeft' : key
  return isRovingKey(mapped) ? mapped : undefined
}

function paragraph (className: string, text: string): HTMLElement {
  const p = document.createElement('p')
  p.className = className
  p.textContent = text
  return p
}

function focusKey (row: string | null): string {
  return `radio:${row ?? ''}`
}

function renderRadio (radio: RadioModel, tabStop: boolean, onChoose: LoadingPageCallbacks['onChoose']): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'radio-row'
  button.setAttribute('role', 'radio')
  button.setAttribute('aria-checked', String(radio.checked))
  button.dataset['focusKey'] = focusKey(radio.row)
  button.tabIndex = tabStop ? 0 : -1
  if (radio.row !== null) button.dataset['row'] = radio.row

  const dot = document.createElement('span')
  dot.className = 'radio-dot'
  const text = document.createElement('span')
  text.className = 'radio-text'
  const label = document.createElement('span')
  label.className = 'radio-label'
  label.textContent = radio.label
  text.append(label)
  if (radio.detail !== undefined) {
    const detail = document.createElement('span')
    detail.className = 'radio-detail'
    const record = document.createElement('span')
    record.textContent = `${radio.detail.record} · `
    const checks = document.createElement('span')
    checks.className = `radio-checks ${radio.detail.tone}`
    checks.textContent = radio.detail.checks
    detail.append(record, checks)
    text.append(detail)
  }
  button.append(dot, text)
  button.addEventListener('click', () => { onChoose(radio.row) })
  return button
}

function renderCrossCheck (container: HTMLElement, crossCheck: boolean, enabled: boolean, onToggle: (on: boolean) => void): void {
  const line = document.createElement('div')
  line.className = 'cross-check-line'
  const label = paragraph('cross-check-label', CROSS_CHECK_LABEL)
  label.id = 'cross-check-label'
  const toggle = createSwitch(crossCheck && enabled, !enabled, onToggle)
  toggle.id = 'cross-check-switch'
  toggle.dataset['focusKey'] = 'cross-check'
  toggle.setAttribute('aria-labelledby', 'cross-check-label')
  toggle.setAttribute('aria-describedby', enabled ? 'cross-check-help' : 'cross-check-help cross-check-note')
  line.append(label, toggle)
  const help = paragraph('cross-check-help', CROSS_CHECK_HELP)
  help.id = 'cross-check-help'
  container.append(line, help)
  if (!enabled) {
    const note = paragraph('cross-check-note', NO_SECOND_SOURCE)
    note.id = 'cross-check-note'
    container.append(note)
  }
}

/**
 * Draws the page. The element that held the keyboard is given it again after the redraw; `focusChecked` puts it on the lit radio
 * instead, for the first drawing after the page opened.
 */
export function renderLoadingPage (container: HTMLElement, info: SiteInfo, trust: SiteTrust | null, callbacks: LoadingPageCallbacks, focusChecked: boolean): void {
  const held = document.activeElement instanceof HTMLElement && container.contains(document.activeElement) ? document.activeElement.dataset['focusKey'] : undefined
  container.replaceChildren()

  const backRow = document.createElement('button')
  backRow.type = 'button'
  backRow.className = 'back-row'
  backRow.dataset['focusKey'] = 'back'
  const backLabel = document.createElement('span')
  backLabel.textContent = LOAD_FROM_TITLE
  backRow.append(backIcon(), backLabel)
  backRow.addEventListener('click', callbacks.onBack)
  container.append(backRow)

  const loading = trust?.loading
  if (loading === undefined) {
    container.append(paragraph('empty-state', 'Not available for this page.'))
    return
  }

  container.append(paragraph('loading-intro', introText(info.displayOrigin.replace(/^https?:\/\//, ''))))

  const radios = loadFromRadios(loading)
  const lit = Math.max(0, radios.findIndex((radio) => radio.checked))
  const group = document.createElement('div')
  group.className = 'radio-group'
  group.setAttribute('role', 'radiogroup')
  group.setAttribute('aria-label', LOAD_FROM_TITLE)
  const buttons = radios.map((radio, index) => renderRadio(radio, index === lit, callbacks.onChoose))
  group.append(...buttons)
  group.addEventListener('keydown', (event) => {
    const key = rovingKeyOf(event.key)
    const current = buttons.findIndex((button) => button === document.activeElement)
    if (key === undefined || current < 0) return
    event.preventDefault()
    const next = buttons[rovingTarget(buttons.map(() => true), current, key)]
    for (const button of buttons) button.tabIndex = button === next ? 0 : -1
    next?.focus()
  })
  container.append(group, document.createElement('hr'))

  renderCrossCheck(container, loading.crossCheck, hasSecondSource(loading), callbacks.onCrossCheck)

  const order = document.createElement('button')
  order.type = 'button'
  order.id = 'open-load-order'
  order.className = 'link-button'
  order.dataset['focusKey'] = 'order'
  order.textContent = ORDER_LINK
  order.addEventListener('click', callbacks.onOpenOrder)
  container.append(document.createElement('hr'), order)

  const target = focusChecked ? buttons[lit] : [...container.querySelectorAll<HTMLElement>('[data-focus-key]')].find((el) => el.dataset['focusKey'] === held)
  queueMicrotask(() => { target?.focus() })
}
