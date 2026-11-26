import type { BringsRow, CodeUseRow } from '../../main/permissions/site-uses.js'
import { chosenHeading, useSwitchLabel, usesIntro } from '../pages/shared/grant-rows.js'

// The words of the Uses page and of the main page's row that leads to it. Composed here from the rows main built, never from
// anything a site wrote: a row's words come from the standards the browser holds, and its tag is the code as the site asked for it.

export const USES_TITLE = 'Uses from your browser'
export const USES_EMPTY = 'This site uses nothing from your browser.'
export const USES_INTRO = usesIntro('site')
export const CHOSEN_HEADING = chosenHeading('site')
export const BRINGS_HEADING = 'Brings its own'
export const ADD_LABEL = 'Add to browser'
export const ADDED_LABEL = 'Added'
export const OPEN_LABEL = 'Open'
export const NOT_IN_PRIVATE = 'Not available in a private window'
export const ON_THE_FLY_WORDS = 'runs only on this site'
/** What a metered group given only this time says in place of a box: nothing is kept, so there is no limit to change. */
export const ONCE_BUDGET_WORDS = 'Only this time, so this limit is not kept.'
/** What the page says when main did not change a daily limit. */
export const BUDGET_NOT_SET = 'The daily limit was not changed.'

/** What a metered row draws under its words: a box to change the day's limit, or the day's use alone for a group given only this time. Nothing for a row that is not metered or was switched off here. */
export function budgetShown (row: CodeUseRow): 'box' | 'use' | undefined {
  if (row.budget === undefined || !row.on) return undefined
  return row.duration === 'remembered' ? 'box' : 'use'
}

/** The name of a row's box and Set button for the keyboard, which a redraw gives back to it. */
export const budgetKeyOf = (row: CodeUseRow): string => `${row.code}\n${row.group}`

/** What a row of "Brings its own" says of the account the site let its integration use. */
export const accountWords = (label: string): string => `uses ${label}`

/** What the switch of that account is called to a screen reader. */
export const accountSwitchLabel = (name: string, label: string): string => `${name} uses ${label}: switch off`

/** How many rows are on: the rows the person switched off in this popup stay listed and do not count, nor do those of a standard switched off in Settings, which serve nothing. */
export function usesOn (rows: readonly CodeUseRow[]): number {
  return rows.filter((row) => row.on && row.standardOff !== true).length
}

/** The main page's row: how many things the site uses now, or that it uses none after the person switched them all off. */
export function summaryWords (count: number): string {
  if (count === 0) return 'Uses nothing from your browser'
  return `Uses ${String(count)} ${count === 1 ? 'thing' : 'things'} from your browser`
}

/** The main page's row for a site that uses nothing yet but brings integrations or widgets of its own: a widget is counted apart, since it is not an integration. */
export function bringsWords (integrations: number, widgets = 0): string {
  const counted = (count: number, one: string, many: string): string => `${String(count)} ${count === 1 ? one : many}`
  const parts = [...integrations > 0 ? [counted(integrations, 'integration', 'integrations')] : [], ...widgets > 0 ? [counted(widgets, 'widget', 'widgets')] : []]
  return `Brings ${parts.join(' and ')} of its own`
}

/** What the switch of a row is called to a screen reader. */
export function switchLabel (row: CodeUseRow): string {
  return useSwitchLabel({ words: row.words, tag: row.tag, once: row.duration === 'this-time', ...(row.standardOff === true ? { standardOff: true as const } : {}) })
}

/** What the Add to browser button of a row is called to a screen reader. */
export function addLabel (row: BringsRow): string {
  return `${ADD_LABEL}: ${row.name}, ${row.onTheFly === undefined ? row.typeWords : `${row.onTheFly.code}, ${ON_THE_FLY_WORDS}`}`
}

/** What the Added mark of a row is called to a screen reader: the same words the button had, with Added in place of Add to browser. */
export function addedLabel (row: BringsRow): string {
  return `${ADDED_LABEL}: ${row.name}, ${row.typeWords}`
}

/** What the Open link of an added row is called to a screen reader. */
export const openLabel = (row: BringsRow): string => `${OPEN_LABEL} ${row.name} in Integrations`

/** What the page says when an integration was not added; the words are the install's, or the browser's when main said none. */
export function notAddedWords (name: string, words: string | undefined): string {
  return `${name} was not added. ${words ?? 'Orivon could not add it.'}`
}
