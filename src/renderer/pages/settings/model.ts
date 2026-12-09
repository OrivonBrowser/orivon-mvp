// What a Settings section is made of. A section is data: rows with a label, a
// help line, keywords for search, and a control. The page renders any of them
// the same way, and search reads the same rows it renders, so the two cannot
// drift apart.
import type { SettingKey } from '../../../main/settings/schema.js'
import type { SettingsState } from './state.js'

export type ChoiceOptions = ReadonlyArray<{ readonly value: string, readonly label: string }>

export type Control =
  /** A choice among a setting's options. Options default to the schema's own, with its labels; a function gives them for a setting whose options the browser holds elsewhere. */
  | { readonly type: 'choice', readonly key: SettingKey, readonly options?: ChoiceOptions | ((state: SettingsState) => ChoiceOptions), readonly locked?: (state: SettingsState) => boolean
    /** Runs when the person picks `value`, before it is saved; true when it dealt with the choice itself (the setting is then whatever it left it), false to save it as chosen. */
    readonly intercept?: (value: string, state: SettingsState) => Promise<boolean> }
  /** `problem` is what the row says when main refuses the value; without it, the search address's own message. */
  | { readonly type: 'text', readonly key: SettingKey, readonly placeholder: string, readonly problem?: string, readonly locked?: (state: SettingsState) => boolean }
  /** `disabled` greys the switch out and shows it off when the setting cannot take effect, and the row's help says why.
   *  `locked` greys it out but keeps showing the saved value, for a setting in effect that cannot be changed here. */
  | { readonly type: 'toggle', readonly key: SettingKey, readonly disabled?: (state: SettingsState) => boolean, readonly locked?: (state: SettingsState) => boolean }
  /** A slider over the whole-number range of an `int` setting (its bounds come from the schema), in steps of `step`, with the value and its `unit` beside it. It saves on release or a key press, not while it is dragged. */
  | { readonly type: 'range', readonly key: SettingKey, readonly step: number, readonly unit: string }
  /** A list of web addresses kept as the newline-separated text of a setting, with a way to add, remove and take the open pages. */
  | { readonly type: 'pageList', readonly key: SettingKey }
  /** The search engines with their keywords, and the form that adds, edits and removes the person's own. */
  | { readonly type: 'engines' }
  /** A keyboard shortcut: its keys, and the buttons that change it. */
  | { readonly type: 'shortcut', readonly id: string }
  /** Usage statistics: the choice, the exact text that would be sent, and what has been. */
  | { readonly type: 'usage' }
  /** The Web3sites kept offline, or those that use permissions: one row each, opening onto what the site may do. */
  | { readonly type: 'web3sites', readonly list: 'kept' | 'permissions' }
  /** What to forget, and the button that forgets it. */
  | { readonly type: 'clearData' }
  /** A control a feature draws itself; `wide` stacks it under its label at full width. It reads what it shows from `state` and acts through `state.request` or a part of `state.part`. */
  | { readonly type: 'custom', readonly wide?: boolean, readonly render: (state: SettingsState) => HTMLElement }
  /** A value shown, not changed; `keys` draws it as a key cap. */
  | { readonly type: 'info', readonly text: (state: SettingsState) => string, readonly keys?: boolean }
  /** A button. With `confirm`, the first click arms it and the second does it. With `shows`, a value is shown before it, on one line cut with an ellipsis, or over several lines with `wrap`. */
  | { readonly type: 'action', readonly label: string, readonly confirm?: string, readonly danger?: boolean, readonly shows?: (state: SettingsState) => string, readonly wrap?: boolean, readonly run: (state: SettingsState) => Promise<void> }

export interface Row {
  readonly id: string
  readonly label: string
  readonly help?: string
  /** The help line when it depends on a value, in place of `help`. */
  readonly helpFor?: (state: SettingsState) => string
  /** More under the help line, on the label's side of the row: a problem with the control and what to do about it. */
  readonly below?: (state: SettingsState) => HTMLElement | null
  /** Words a person might search for that the label and help do not use. */
  readonly keywords?: readonly string[]
  /** More search words that depend on what the profile holds (the names of its rows): searched with `keywords`, read at each search. */
  readonly keywordsFor?: (state: SettingsState) => readonly string[]
  readonly control: Control
  /** A heading shown above this row when it is the first of its group. */
  readonly group?: string
  /** In a section with a body: the place a search hit for this row opens, as `/<place>` with its query and hash. */
  readonly rest?: string
  /** A row that is not drawn in Settings but found by its search: the hit opens this page of the shell, as `pages` opens it, in place of a place here. */
  readonly opens?: { readonly page: string, readonly path: string }
  /** Absent means always shown. */
  readonly visible?: (state: SettingsState) => boolean
}

/** How a section's body moves around inside its own part of the address: what follows `/<section>`, with its query and hash. */
export interface SectionNav {
  /** The part of the address after `/<section>` now: empty on the section's first place. */
  readonly rest: () => string
  /** Runs when the address moved and the body did not do it (back and forward, a link elsewhere in Settings), never for its own `go` and `replace`. Returns the way to stop listening. */
  readonly onRest: (listener: (rest: string) => void) => () => void
  /** A new history entry at `rest`, which starts with `/`, `?` or `#` (a `/` is put before anything else). */
  readonly go: (rest: string) => void
  /** The current history entry takes `rest`. */
  readonly replace: (rest: string) => void
  /** The page scrolls inside `.content`, so the window never does. */
  readonly scrollToTop: () => void
  /** Another section of Settings shows `rest`, in this page, without loading it again. */
  readonly showSection: (section: string, rest?: string) => void
  /** Whether something in this section needs the person: the sidebar's line for the section carries the amber dot while it is true. */
  readonly attention: (needs: boolean) => void
}

/** Draws the whole of a section into `host` and returns what undoes it. Called once per visit to the section, not once per redraw. */
export type SectionBody = (host: HTMLElement, nav: SectionNav) => () => void

export interface Section {
  readonly id: string
  readonly title: string
  readonly intro?: string
  readonly rows: readonly Row[]
  /** A section with a body draws itself and owns the address after `/<section>`, query and hash included. Its rows are not listed on the page: they are what a search finds, each naming the place it opens in `rest`. */
  readonly body?: SectionBody
  /**
   * Says whether something in the section needs the person while its body is not on show, so the sidebar's line carries the dot from every section: a read of
   * the data with nothing drawn, repeated when the data changes, for as long as the page lives. `set` is called with every answer. `shown` says whether the
   * body is on show, which reports for itself through `SectionNav.attention` and whose last answer the line keeps once it is left, so nothing is read then.
   */
  readonly watchAttention?: (set: (needs: boolean) => void, shown: () => boolean) => void
}
