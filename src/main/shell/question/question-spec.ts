// What a question to the person is, as data: the spec a caller hands to
// `askQuestion`, the view the panel is drawn from, and the cleaning every
// string passes through on the way. No `electron` import, so it is unit
// tested without a window and survives an engine change.
import { spellHidden, TORN_SPELLING } from '../../../standards/decoders/hidden-characters.js'
import { readIntegrationMark } from '../../../trust/integration-mark.js'
import { readLook } from '../../../trust/provider-look.js'
import { providerLine } from '../../../trust/provider-name.js'
import { shownOrigin } from '../../builtin-agent/shown-origin.js'
import type { RiskLevel } from '../../consent/risk-scale.js'
import { amountAllows, doublePressNote, type QuestionAmount, type QuestionBadge, type QuestionChoice, type QuestionOption } from './question-rows.js'

export type { QuestionAmount, QuestionBadge, QuestionChoice, QuestionOption } from './question-rows.js'

/** `consent` and `confirm` change what a page or app may do or hold; `notice` only informs; the `page-*` kinds are a page's own alert, confirm and prompt, drawn in a style a page cannot dress up as a grant. */
export type QuestionKind = 'consent' | 'confirm' | 'notice' | 'page-alert' | 'page-confirm' | 'page-prompt'

export interface QuestionSpec {
  readonly kind: QuestionKind
  readonly title?: string
  readonly message: string
  /** Extra lines under the message, shown as written: a `\n` is a line break. */
  readonly detail?: string
  /**
   * Draws the panel in the warning style. `'highest'` is the level above it, for a grant that lets a page run a program on
   * this computer: a red band reading "Highest risk" above the title, and every button but the way out answers only on a
   * double press. Only the panel can hold it, so a question with no window to ask in is answered with its way out.
   */
  readonly warning?: boolean | 'highest'
  /** The site or app the question is about, computed in main from a committed address, never from page text. */
  readonly origin?: string
  /** Left to right, at most MAX_BUTTONS. */
  readonly buttons: readonly string[]
  /** The index every way out but a click answers with: Escape, a closed tab, a navigation, an abort. */
  readonly cancelId: number
  /** Indexes that ignore the person for GUARD_MS after every show. */
  readonly guarded?: readonly number[]
  /**
   * Indexes that answer only on a second press within `DOUBLE_PRESS_MS` of the first, and only once the pointer (or
   * the keyboard's focus) has arrived on the button after the guard. Each is guarded too. For a grant that a page
   * with a file's own authority is to be given.
   */
  readonly doublePress?: readonly number[]
  /**
   * Indexes that become double-press buttons while a row shown at high or severe risk is on (`choices[].risk`), and are
   * single-press again when it is switched off. Each is guarded too. For a button that grants whatever the switches say.
   */
  readonly doublePressWhenRisky?: readonly number[]
  /** A line above the buttons about the `doublePress` buttons, named by their own labels. The `doublePressWhenRisky` ones get theirs from the panel. */
  readonly doublePressNote?: string
  /** `dialog` starts on the panel itself, so a key meant for the page lands on no button; a number starts on that button. */
  readonly focus?: 'dialog' | number
  /** A text box, for a page's `prompt()`. */
  readonly input?: { readonly initial: string }
  readonly checkboxLabel?: string
  /** Rows with a switch each, drawn under the message; the answer names the ones left on. */
  readonly choices?: readonly QuestionChoice[]
  /** A line under the rows that shows only while some switch is off. */
  readonly choicesNote?: string
  /** The level the whole question is shown at, for a question about one thing and so with no rows: a chip beside the message. */
  readonly risk?: RiskLevel
  /** The asker's Web3 Score, drawn beside the origin. Left out while the score is pending or could not be read. */
  readonly badge?: QuestionBadge
  /** An image drawn beside the title, as a `data:` URL main built from bytes it has vetted (`ICON_URL`); any other value is dropped. For a question about one thing, such as an integration offered by a site. */
  readonly icon?: string
  /** At most MAX_FACTS short lines under the message, each written `Label: value`. */
  readonly facts?: readonly string[]
  /** A list of which exactly one is picked, drawn as radio rows; the answer names the pick. At most MAX_OPTIONS. */
  readonly options?: readonly QuestionOption[]
  /** A short heading over `options`. */
  readonly optionsLabel?: string
  /** A link under the message that does something for the person without answering: its text. What it does is the asker's `onLink`; the question stays open. */
  readonly link?: string
}

/**
 * What an asker may change in a question while it is open: the lines and the list of which one is picked, because they follow a fact that was
 * still arriving when the question was drawn, and the switch for a choice of the person's own, which a change may add and never take away or
 * reword: the person may have ticked it already, and an answer is read against the switch they were shown. The buttons, the rows, the guard and
 * the origin are never in it. A field stated as `undefined` is taken out of the question; `checkboxLabel` is never taken out, and `undefined` there changes nothing.
 */
export interface QuestionChange {
  readonly detail: string | undefined
  readonly facts: readonly string[] | undefined
  readonly options: readonly QuestionOption[] | undefined
  readonly optionsLabel: string | undefined
  readonly checkboxLabel: string | undefined
}

/** `spec` with the words and list of `change` in place of its own, for `normaliseSpec` to clean. The switch `spec` has stays as it is; a switch `change` names is added only to a `spec` that has none. */
export function changedSpec (spec: QuestionSpec, change: QuestionChange): QuestionSpec {
  const { detail: _detail, facts: _facts, options: _options, optionsLabel: _label, ...kept } = spec
  return {
    ...kept,
    ...(change.detail === undefined ? {} : { detail: change.detail }),
    ...(change.facts === undefined ? {} : { facts: change.facts }),
    ...(change.options === undefined ? {} : { options: change.options }),
    ...(change.optionsLabel === undefined ? {} : { optionsLabel: change.optionsLabel }),
    ...(spec.checkboxLabel !== undefined || change.checkboxLabel === undefined ? {} : { checkboxLabel: change.checkboxLabel })
  }
}

/** The same shape as Electron's `MessageBoxReturnValue`, so a call site swaps one call for the other. */
export interface QuestionResult {
  readonly response: number
  readonly checkboxChecked: boolean
  readonly text?: string
  /** The person pressed this button, as opposed to a way out (Escape, a closed tab, a navigation, an abort) answering with `cancelId`. */
  readonly clicked?: true
  /** The ids of the `choices` left switched on when a button was pressed; absent for a way out and for a question with no choices. */
  readonly chosen?: readonly string[]
  /** The id of the entry picked in `options`, when the spec has them; absent otherwise. */
  readonly option?: string
  /** The number each row with an `amount` ended on, by the row's id, switched on or off; absent when no row has one. `null` is an empty box, and only on a row that says what empty means. Main's own list: a value is in it only if the row's bounds allowed it. */
  readonly amounts?: Readonly<Record<string, number | null>>
}

/** What the panel's page is told on each show; main alone decides every field. */
export interface QuestionView {
  readonly id: string
  readonly kind: QuestionKind
  readonly title: string | undefined
  readonly message: string
  readonly detail: string | undefined
  readonly warning: boolean | 'highest'
  readonly origin: string | undefined
  readonly buttons: readonly string[]
  readonly cancelId: number
  readonly guarded: readonly number[]
  /** The buttons that need two presses now: `doublePress` plus the `doublePressWhenRisky` ones a risky row has turned. */
  readonly doublePress: readonly number[]
  /** The buttons that may become double-press when a row is switched on, so the page watches them too. */
  readonly doublePressWhenRisky: readonly number[]
  /** The line above the buttons that says which need two presses and why; empty when none does. */
  readonly doubleNote: string
  readonly doublePressMs: number
  readonly focus: 'dialog' | number
  readonly input: { readonly initial: string, readonly max: number } | undefined
  readonly checkboxLabel: string | undefined
  readonly choices: readonly QuestionChoice[] | undefined
  readonly choicesNote: string | undefined
  readonly risk: RiskLevel | undefined
  readonly badge: QuestionBadge | undefined
  readonly icon?: string
  readonly facts: readonly string[]
  readonly options: readonly QuestionOption[] | undefined
  readonly optionsLabel?: string
  readonly link?: string
  /** The tallest the card may be: the room the window leaves the view (`OverlayWindow.room`). The page bounds its card by it, so a card taller than that scrolls its body and keeps its answers in view; absent, the panel's own largest height holds. */
  readonly room?: number
  readonly guardMs: number
}

/** A guarded button ignores clicks and keys for this long after the panel appears, so a click or key meant for the page cannot land on it. */
export const GUARD_MS = 500
/** The second press of a double-press button must come within this long of the first. */
export const DOUBLE_PRESS_MS = 1500
export const MAX_BUTTONS = 4
/** The most rows a question's switches may hold: more than a manifest can declare capabilities. */
export const MAX_CHOICES = 30
/** The most short lines a question may carry under its message. */
export const MAX_FACTS = 4
/** The most entries a pick-one list may hold. */
export const MAX_OPTIONS = 8
/** The longest text a question's box holds: what a page's own request may carry, so a page's default comes back whole. */
export const MAX_INPUT = 100_000

const MAX_LABEL = 60
const MAX_LINK = 80
const MAX_CHOICE_ID = 60
const MAX_CHOICE_MESSAGE = 4000
const MAX_TAG = 40
const MAX_AMOUNT_WORDS = 40
const MAX_FACT = 300
const MAX_PROVIDER = 60
const MAX_NOTE = 200
const MAX_TITLE = 120
const MAX_ORIGIN = 300
const MAX_MESSAGE = 2000
const MAX_DETAIL = 4000

/** The `data:` URLs an icon may be: the types the contract names, in base64, no longer than 64 KiB of bytes makes. */
export const ICON_URL = /^data:image\/(?:png|webp|x-icon|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/
const MAX_ICON = 87_500
const MAX_PAGE_MESSAGE = 1000
const MAX_PAGE_LINES = 12

/** Line ends unified, a tab drawn as a space and every character that draws as nothing or as a blank spelled as `\u{...}`; line breaks stay. */
function strip (text: string): string {
  return text.replace(/\r\n?/gu, '\n').split('\n').map((line) => spellHidden(line.replace(/\t/gu, ' '))).join('\n')
}

/** Bidirectional controls: they reorder what is drawn around them, so a page could make its text read as another's. */
const BIDI = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/gu
const CONTROLS = /\p{Cc}/gu

/** A page's own words: line ends unified, the bidirectional controls and every control but newline and tab removed, and nothing spelled, so the page's characters (an emoji's selector, a joiner) reach the person as it wrote them. */
function pageWords (text: string): string {
  return text.replace(/\r\n?/gu, '\n').replace(BIDI, '').replace(CONTROLS, (char) => char === '\n' || char === '\t' ? char : '')
}

/**
 * The text of a box the person edits and the page gets back (a page's `prompt()` default), not text they read to decide: the page's own words,
 * so pressing OK hands the page its own characters and not their escapes. Cut to `max` characters on a whole character.
 */
export function cleanInput (text: string, max: number): string {
  const kept = pageWords(text)
  const chars = [...kept]
  return chars.length <= max ? kept : chars.slice(0, max).join('')
}

function cut (text: string, max: number): string {
  const chars = [...text]
  return chars.length <= max ? text : `${chars.slice(0, max - 3).join('').replace(TORN_SPELLING, '')}...`
}

/** Text a caller wrote: hidden characters spelled, length capped; line breaks stay. */
export function cleanText (text: string, max: number): string {
  return cut(strip(text), max)
}

/** Every break that starts a new line when a page's text is drawn: CR LF, CR, next line and the line and paragraph separators. */
const LINE_ENDS = /\r\n?|[\u0085\u2028\u2029]/gu

/**
 * The text of a page's own `alert()`, `confirm()` or `prompt()`: the page's words (`pageWords`), capped in length and in lines so a page cannot push
 * the buttons off the panel; every line end is read as a line feed first, so a separator the panel draws as a break counts as one. It is not a record
 * of a decision, and a joiner or a selector is part of how ordinary words are written, so nothing is spelled here; the text the browser writes about
 * a grant, an install, a link or a payment is spelled by `cleanText`.
 */
export function sanitizePageText (text: string, maxLength = MAX_PAGE_MESSAGE, maxLines = MAX_PAGE_LINES): string {
  const lines = pageWords(text.replace(LINE_ENDS, '\n')).split('\n')
  const kept = lines.length > maxLines ? [...lines.slice(0, maxLines - 1), '...'] : lines
  const joined = kept.join('\n')
  const chars = [...joined]
  return chars.length <= maxLength ? joined : `${chars.slice(0, maxLength - 3).join('')}...`
}

export const isPageKind = (kind: QuestionKind): boolean => kind.startsWith('page-')

/** True for a question only the panel may ask: a page's own, and the highest-risk level, whose double press a native box cannot hold. */
export const needsPanel = (spec: Pick<QuestionSpec, 'kind' | 'warning'>): boolean => isPageKind(spec.kind) || spec.warning === 'highest'

/** True for the kinds that change what is allowed: they need the toolbar in view, so the person sees where the question comes from. */
export const needsToolbar = (spec: Pick<QuestionSpec, 'kind'>): boolean => spec.kind === 'consent' || spec.kind === 'confirm'

const RISKS: readonly string[] = ['low', 'medium', 'high', 'severe']
const LEVELS: readonly unknown[] = [1, 2, 3, 4]

const cleanRisk = (risk: unknown): RiskLevel | undefined => typeof risk === 'string' && RISKS.includes(risk) ? risk as RiskLevel : undefined

/**
 * The amount with its words cleaned, or none when its bounds are not whole numbers with the value between them, or when it says what an empty
 * box means in no words. A value of `null` is between them only for a row that does say.
 */
function cleanAmount (amount: QuestionAmount | undefined): QuestionAmount | undefined {
  if (amount === undefined) return undefined
  const emptyWords = amount.emptyWords === undefined ? undefined : typeof amount.emptyWords === 'string' ? cleanText(amount.emptyWords, MAX_AMOUNT_WORDS).trim() : ''
  if (emptyWords === '') return undefined
  const bounds = { min: 0, max: Number.MAX_SAFE_INTEGER }
  if (!amountAllows(bounds, amount.min) || !amountAllows(bounds, amount.max) || amount.min > amount.max || !amountAllows({ min: amount.min, max: amount.max, ...(emptyWords === undefined ? {} : { emptyWords }) }, amount.value)) return undefined
  return {
    value: amount.value,
    min: amount.min,
    max: amount.max,
    ...(emptyWords === undefined ? {} : { emptyWords }),
    before: cleanText(amount.before, MAX_AMOUNT_WORDS).trim(),
    after: cleanText(amount.after, MAX_AMOUNT_WORDS).trim()
  }
}

/** Rows with a clean, unique id and text, at most MAX_CHOICES of them. */
function cleanChoices (choices: readonly QuestionChoice[]): readonly QuestionChoice[] {
  const seen = new Set<string>()
  const kept: QuestionChoice[] = []
  for (const choice of choices) {
    const id = cleanText(choice.id, MAX_CHOICE_ID)
    if (id === '' || seen.has(id) || kept.length >= MAX_CHOICES) continue
    seen.add(id)
    const risk = cleanRisk(choice.risk)
    const tag = choice.tag === undefined ? '' : cleanText(choice.tag, MAX_TAG).trim()
    const amount = cleanAmount(choice.amount)
    kept.push({
      id,
      icon: cleanText(choice.icon, MAX_CHOICE_ID),
      message: cleanText(choice.message, MAX_CHOICE_MESSAGE),
      ...(choice.detail === undefined ? {} : { detail: cleanText(choice.detail, MAX_CHOICE_MESSAGE) }),
      ...(choice.warning === true ? { warning: true } : {}),
      ...(choice.on === true ? { on: true } : {}),
      ...(risk === undefined ? {} : { risk }),
      ...(tag === '' ? {} : { tag }),
      ...(choice.fixed === true ? { fixed: true } : {}),
      ...(amount === undefined ? {} : { amount })
    })
  }
  return kept
}

/** At most MAX_OPTIONS entries with a clean, unique id and words, exactly one of them selected: the first marked, else the first. None when none is left. */
function cleanOptions (options: readonly QuestionOption[]): readonly QuestionOption[] | undefined {
  const seen = new Set<string>()
  const kept: Array<{ id: string, message: string, detail?: string, tag?: string, score?: Exclude<QuestionOption['score'], undefined>, marked: boolean }> = []
  for (const option of options) {
    const id = cleanText(option.id, MAX_CHOICE_ID)
    if (id === '' || seen.has(id) || kept.length >= MAX_OPTIONS) continue
    seen.add(id)
    const tag = option.tag === undefined ? '' : cleanText(option.tag, MAX_TAG).trim()
    kept.push({
      id,
      message: cleanText(option.message, MAX_CHOICE_MESSAGE),
      ...(option.detail === undefined ? {} : { detail: cleanText(option.detail, MAX_CHOICE_MESSAGE) }),
      ...(tag === '' ? {} : { tag }),
      ...(option.score === null || LEVELS.includes(option.score) ? { score: option.score } : {}),
      marked: option.selected === true
    })
  }
  if (kept.length === 0) return undefined
  const picked = Math.max(0, kept.findIndex((option) => option.marked))
  return kept.map(({ marked: _marked, ...option }, index) => index === picked ? { ...option, selected: true } : option)
}

type Fields = Readonly<Record<string, unknown>>

const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value)

/** A provider's name as the badge draws it: `providerLine`, cut within MAX_PROVIDER. */
const badgeName = (name: string): string => providerLine(name, MAX_PROVIDER)

/**
 * An integration asker's mark with the name of its provider, and of the provider of its look, written as the badge draws them. The mark's own reader
 * refuses a name that holds a character that draws as blank, and a refused mark leaves the person no level at all; spelled, the name is plain text,
 * the level stays, and the look still names the same provider as the mark.
 */
function markWithDrawnNames (mark: unknown): unknown {
  if (!isFields(mark)) return mark
  const look = mark['look']
  return {
    ...mark,
    ...(typeof mark['by'] === 'string' ? { by: badgeName(mark['by']) } : {}),
    ...(isFields(look) && typeof look['by'] === 'string' ? { look: { ...look, by: badgeName(look['by']) } } : {})
  }
}

/** A score badge main computed: a level from 1 to 4 or none (`Not rated`), the provider's name when one judged and how it draws its verdict, read again here. For an integration asker the mark stands for all three. Anything else is no badge. */
function cleanBadge (badge: QuestionBadge): QuestionBadge | undefined {
  if (badge.integration !== undefined) {
    const integration = readIntegrationMark(markWithDrawnNames(badge.integration))
    return integration === undefined ? undefined : { level: integration.level, ...(integration.by === undefined ? {} : { by: integration.by }), integration }
  }
  if (badge.level !== null && !LEVELS.includes(badge.level)) return undefined
  const by = badge.by === undefined ? '' : badgeName(badge.by)
  const look = badge.level === null ? undefined : readLook(badge.look)
  return { level: badge.level, ...(by === '' || badge.level === null ? {} : { by }), ...(look === undefined ? {} : { look }) }
}

/** At most MAX_FACTS lines, cleaned and none empty. */
const cleanFacts = (facts: readonly string[]): readonly string[] => facts.map((fact) => cleanText(fact, MAX_FACT).trim()).filter((fact) => fact !== '').slice(0, MAX_FACTS)

const inRange = (index: number, length: number): boolean => Number.isInteger(index) && index >= 0 && index < length

/** The spec with every string cleaned and every index kept inside the buttons. Throws on a spec with no button to answer with. */
export function normaliseSpec (spec: QuestionSpec): QuestionSpec {
  const buttons = spec.buttons.slice(0, MAX_BUTTONS).map((label) => cleanText(label, MAX_LABEL))
  if (buttons.length === 0) throw new Error('a question needs at least one button')
  const page = isPageKind(spec.kind)
  const clean = (text: string, max: number): string => page ? sanitizePageText(text, max) : cleanText(text, max)
  const wanted = spec.focus ?? (needsToolbar(spec) ? 'dialog' : 0)
  const cancelId = inRange(spec.cancelId, buttons.length) ? spec.cancelId : buttons.length - 1
  // The highest level asks for two presses on every button that is not the way out, whatever the caller listed.
  const everyAnswer = spec.warning === 'highest' ? buttons.map((_, index) => index).filter((index) => index !== cancelId) : []
  const doublePress = [...new Set([...(spec.doublePress ?? []), ...everyAnswer])].filter((index) => inRange(index, buttons.length))
  const whenRisky = [...new Set(spec.doublePressWhenRisky ?? [])].filter((index) => inRange(index, buttons.length) && !doublePress.includes(index))
  const options = spec.options === undefined ? undefined : cleanOptions(spec.options)
  const badge = spec.badge === undefined ? undefined : cleanBadge(spec.badge)
  const facts = spec.facts === undefined ? [] : cleanFacts(spec.facts)
  const risk = cleanRisk(spec.risk)
  return {
    kind: spec.kind,
    ...(spec.title === undefined ? {} : { title: cleanText(spec.title, MAX_TITLE) }),
    message: clean(spec.message, page ? MAX_PAGE_MESSAGE : MAX_MESSAGE),
    ...(spec.detail === undefined ? {} : { detail: clean(spec.detail, page ? MAX_PAGE_MESSAGE : MAX_DETAIL) }),
    ...(spec.warning === true || spec.warning === 'highest' ? { warning: spec.warning } : {}),
    ...(spec.origin === undefined ? {} : { origin: cleanText(shownOrigin(spec.origin), MAX_ORIGIN) }),
    buttons,
    cancelId,
    guarded: [...new Set([...(spec.guarded ?? []), ...doublePress, ...whenRisky])].filter((index) => inRange(index, buttons.length)),
    ...(doublePress.length === 0 ? {} : { doublePress }),
    ...(whenRisky.length === 0 ? {} : { doublePressWhenRisky: whenRisky }),
    ...(spec.doublePressNote === undefined || doublePress.length === 0 ? {} : { doublePressNote: cleanText(spec.doublePressNote, MAX_NOTE) }),
    // At the highest level the keyboard starts on the way out, whatever the caller asked.
    focus: spec.warning === 'highest' ? cancelId : wanted === 'dialog' || inRange(wanted, buttons.length) ? wanted : 'dialog',
    ...(spec.input === undefined ? {} : { input: { initial: cleanInput(spec.input.initial, MAX_INPUT) } }),
    ...(spec.checkboxLabel === undefined ? {} : { checkboxLabel: cleanText(spec.checkboxLabel, MAX_LABEL) }),
    ...(spec.choices === undefined ? {} : { choices: cleanChoices(spec.choices) }),
    ...(spec.choicesNote === undefined ? {} : { choicesNote: cleanText(spec.choicesNote, MAX_MESSAGE) }),
    ...(risk === undefined ? {} : { risk }),
    ...(badge === undefined ? {} : { badge }),
    ...(spec.icon !== undefined && !page && spec.icon.length <= MAX_ICON && ICON_URL.test(spec.icon) ? { icon: spec.icon } : {}),
    ...(facts.length === 0 ? {} : { facts }),
    ...(options === undefined ? {} : { options }),
    ...(options === undefined || spec.optionsLabel === undefined ? {} : { optionsLabel: cleanText(spec.optionsLabel, MAX_LABEL) }),
    ...(spec.link === undefined || page || cleanText(spec.link, MAX_LINK).trim() === '' ? {} : { link: cleanText(spec.link, MAX_LINK).trim() })
  }
}

/**
 * The panel names the origin once, in its header. A native box has no header, so a caller writes the origin
 * as the title and as the last detail line too; those two copies are dropped here and nowhere else.
 */
function withoutRepeatedOrigin (spec: QuestionSpec): { title: string | undefined, detail: string | undefined } {
  const { origin, title, detail } = spec
  if (origin === undefined || isPageKind(spec.kind)) return { title, detail }
  const lines = detail?.split('\n')
  while (lines !== undefined && lines.length > 0 && lines[lines.length - 1]?.trim() === origin) lines.pop()
  const remaining = lines?.join('\n').trimEnd()
  return {
    title: title?.trim() === origin ? undefined : title,
    detail: remaining === undefined || remaining === '' ? undefined : remaining
  }
}

/** The view the panel's page is drawn from. */
export function viewOf (id: string, spec: QuestionSpec): QuestionView {
  const { title, detail } = withoutRepeatedOrigin(spec)
  return {
    id,
    kind: spec.kind,
    title,
    message: spec.message,
    detail,
    warning: spec.warning === 'highest' ? 'highest' : spec.warning === true,
    origin: spec.origin,
    buttons: spec.buttons,
    cancelId: spec.cancelId,
    guarded: spec.guarded ?? [],
    doublePress: spec.doublePress ?? [],
    doublePressWhenRisky: spec.doublePressWhenRisky ?? [],
    doubleNote: doublePressNote(spec, spec.doublePress ?? []),
    doublePressMs: DOUBLE_PRESS_MS,
    focus: spec.focus ?? 'dialog',
    input: spec.input === undefined ? undefined : { initial: spec.input.initial, max: MAX_INPUT },
    checkboxLabel: spec.checkboxLabel,
    choices: spec.choices,
    choicesNote: spec.choicesNote,
    risk: spec.risk,
    badge: spec.badge,
    ...(spec.icon === undefined ? {} : { icon: spec.icon }),
    facts: spec.facts ?? [],
    options: spec.options,
    ...(spec.optionsLabel === undefined ? {} : { optionsLabel: spec.optionsLabel }),
    ...(spec.link === undefined ? {} : { link: spec.link }),
    guardMs: GUARD_MS
  }
}
