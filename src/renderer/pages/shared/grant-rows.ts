// The rows that say what something was let do: the site-info popup draws them for a site, and an integration's page draws the same
// ones for the integration, so a grant reads the same in both places: the same icon, words, switch and chips. A row is built here
// and never decides anything: the caller makes the control, sends what the person pressed, and draws again from what main answers.
import { h } from './dom.js'
import { grantIcon } from './grant-icons.js'
import type { GrantIconKind } from './grant-icons.js'
import { stopIcon } from './icons.js'

export type RiskLevel = 'low' | 'medium' | 'high' | 'severe'

export const ONLY_THIS_TIME = 'Only this time'

/** What a row says under its words when the person switched off the standard of its code in Settings: the grant is kept and serves nothing until it is switched on. */
export const STANDARD_OFF_WORDS = 'Off in Standards'

/** What a list of uses says over its switches, for the site or the integration they are about. */
export const usesIntro = (holder: 'site' | 'integration'): string => `Switch off anything you do not want this ${holder} to use. It can ask again.`

/** What the list of choices made for the holder is headed. */
export const chosenHeading = (holder: 'site' | 'integration'): string => `Chosen for this ${holder}`

export const CHANGE_LABEL = 'Change'

/** The Chrome-style on/off control every row uses: a real button with `aria-checked`, so the visual state is the accessible one. */
export function createSwitch (checked: boolean, disabled: boolean, onToggle: (next: boolean) => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'switch'
  button.setAttribute('role', 'switch')
  button.setAttribute('aria-checked', String(checked))
  button.classList.toggle('on', checked)
  button.disabled = disabled

  const thumb = document.createElement('span')
  thumb.className = 'switch-thumb'
  button.append(thumb)

  button.addEventListener('click', () => {
    const next = button.getAttribute('aria-checked') !== 'true'
    button.setAttribute('aria-checked', String(next))
    button.classList.toggle('on', next)
    onToggle(next)
  })

  return button
}

/** What stands where a switch would, for a state the person cannot change: "Required", or "On" or "Off" for a group that cannot be switched. */
export function stateBadge (words: string): HTMLElement {
  return h('span', { className: 'grant-state', textContent: words })
}

/**
 * The chip a group wears when its risk is high or severe. Low and medium say nothing, so a chip always means "look twice"; severe also wears
 * a stop icon, so it is never taken for high by its colour alone. None is green: a row never says a grant is safe.
 */
export function riskChip (risk: RiskLevel): HTMLElement | null {
  if (risk !== 'high' && risk !== 'severe') return null
  const words = risk === 'severe' ? 'Severe' : 'High'
  const chip = h('span', { className: 'risk-chip', title: `${words} risk` }, risk === 'severe' ? stopIcon() : null, words)
  chip.dataset['risk'] = risk
  chip.setAttribute('aria-label', `${words} risk`)
  return chip
}

/**
 * One permission: its icon, what it lets the holder do, and the control that grants it. `warning` draws it amber. `detail` is a line under
 * the words, when there is something worth saying about what the grant was used for. The icon is a sibling before the message, never inside it.
 */
export function grantRow (kind: GrantIconKind, message: string, warning: boolean, control: HTMLElement, detail?: string): HTMLElement {
  const li = h('li', { className: 'row' })
  li.classList.toggle('warning', warning)
  const text = h('span', { className: 'row-message', textContent: message })
  if (detail !== undefined) text.append(h('span', { className: 'row-detail', textContent: detail }))
  li.append(grantIcon(kind), text, control)
  return li
}

/** What a use row says: one group of a code, the standard it came from, and who answers it. */
export interface UseRowParts {
  readonly code: string
  readonly group: string
  readonly icon: GrantIconKind
  /** "Ethereum network (read)". */
  readonly words: string
  /** The id of the words, for a screen reader that follows it. */
  readonly wordsId?: string
  /** What the group lets the holder do, shown when the pointer rests on the row. */
  readonly detail?: string
  /** The code as the holder asked for it, drawn small under the words. */
  readonly tag: string
  /** Who answers it: "the IPFS node (this computer)". */
  readonly provider: string
  /** False for a row that was switched off and stays listed: it is drawn dimmer. */
  readonly on: boolean
  /** The group was given for this visit only. */
  readonly once?: boolean
  /** The holder can do without it. */
  readonly optional?: boolean
  /** The level the group is drawn at; a chip shows for high and severe only. */
  readonly risk?: RiskLevel
  /** A line of its own under the meta line, for why the holder uses it. */
  readonly note?: string
  /** The holder keeps the grant and the person switched off the standard of its code in Settings, so it serves nothing: the row is drawn dim with `STANDARD_OFF_WORDS` under it. */
  readonly standardOff?: true
}

function span (className: string, text: string): HTMLElement {
  return h('span', { className, textContent: text })
}

/**
 * A group of a code: the icon, the words with the chips beside them, the code and who answers it, the control, and under them the slot for the
 * day's use against the daily limit of a metered group.
 */
export function useRow (parts: UseRowParts, control: HTMLElement, budget: HTMLElement | null): HTMLElement {
  const li = h('li', { className: parts.on && parts.standardOff !== true ? 'row use-row' : 'row use-row off' })
  li.dataset['code'] = parts.code
  li.dataset['group'] = parts.group
  if (parts.detail !== undefined) li.title = parts.detail

  const words = span('use-words', parts.words)
  if (parts.wordsId !== undefined) words.id = parts.wordsId
  const head = h('span', { className: 'use-head' }, words)
  if (parts.once === true) head.append(span('use-once', ONLY_THIS_TIME))
  if (parts.optional === true) head.append(span('use-optional', 'Optional'))
  const chip = parts.risk === undefined ? null : riskChip(parts.risk)
  if (chip !== null) head.append(chip)
  const meta = h('span', { className: 'use-meta' }, span('use-tag', parts.tag), ' · ', span('use-provider', parts.provider))
  const text = h('span', { className: 'use-text' }, head, meta)
  if (parts.note !== undefined) text.append(span('use-note', parts.note))
  if (parts.standardOff === true) text.append(span('use-note use-standard-off', STANDARD_OFF_WORDS))

  li.append(grantIcon(parts.icon), text, control)
  if (budget !== null) li.append(budget)
  return li
}

/** What a switch is called to a screen reader. */
export function useSwitchLabel (parts: Pick<UseRowParts, 'words' | 'tag' | 'once' | 'standardOff'>): string {
  return `${parts.words}, ${parts.tag}${parts.once === true ? `, ${ONLY_THIS_TIME.toLowerCase()}` : ''}${parts.standardOff === true ? `, ${STANDARD_OFF_WORDS.toLowerCase()}` : ''}`
}

/** The link of a chosen row: the way to change the choice. */
export interface ChosenChange {
  /** The words on the link: "Change". */
  readonly words: string
  /** What the link is called to a screen reader. */
  readonly label: string
  readonly onPress: () => void
  /** Marks the link so the keyboard comes back to it when the page is drawn again. */
  readonly mark?: (link: HTMLButtonElement) => void
}

/** A choice made for the holder that has one answer rather than a switch each. It has no link when the choice cannot be changed now. */
export interface ChosenRowParts {
  readonly id: string
  readonly label: string
  readonly value: string
  readonly change?: ChosenChange
}

export function chosenRow (parts: ChosenRowParts): HTMLElement {
  const li = h('li', { className: 'row chosen-row' })
  li.dataset['chosen'] = parts.id
  li.append(h('span', { className: 'row-message' }, span('chosen-label', `${parts.label}: `), span('chosen-value', parts.value)))
  const change = parts.change
  if (change !== undefined) {
    const link = h('button', { type: 'button', className: 'link-button', textContent: change.words })
    link.setAttribute('aria-label', change.label)
    link.addEventListener('click', change.onPress)
    change.mark?.(link)
    li.append(link)
  }
  return li
}
