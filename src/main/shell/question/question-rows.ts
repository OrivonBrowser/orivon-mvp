// The parts of a question that are rows rather than words: a switch per thing asked for, a pick-one list, the
// asker's score badge, and the rule that turns a button into a double press while a high-risk row is on. Types and
// pure functions only (no `electron`), so the cleaning in `./question-spec.ts` and the overlay in
// `./question-overlay.ts` share one reading of a row.
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import type { ProviderLook } from '../../../trust/provider-look.js'
import type { ScoreLevel } from '../../../trust/website-level.js'
import { needsDoublePress, type RiskLevel } from '../../consent/risk-scale.js'

export type { RiskLevel } from '../../consent/risk-scale.js'

/**
 * A whole number the person may change on a row before answering, such as the most a group may use in a day. It is drawn as
 * `before [number] after` and answered by number, never by the page being asked about: the question's panel reports it to main,
 * which checks it against `min` and `max` it holds itself.
 *
 * A row may also let the box be empty, and an empty box is then an answer of its own (the daily limit of a holder the browser leaves
 * uncapped: empty is no limit). `emptyWords` says so, with the words the empty box shows; only a row that has them starts at `null` or
 * takes `null` as an answer.
 */
export interface QuestionAmount {
  readonly value: number | null
  readonly min: number
  readonly max: number
  /** What an empty box means, in the words it shows ("No limit"). Present only on a row whose box may be left empty. */
  readonly emptyWords?: string
  /** The words before the box ("Up to"). */
  readonly before: string
  /** The words after it ("tokens a day"). */
  readonly after: string
}

/** Whether `value` is an answer `amount` allows: a whole number between its bounds, or empty (`null`) where the row says what an empty box means. */
export const amountAllows = (amount: Pick<QuestionAmount, 'min' | 'max' | 'emptyWords'>, value: unknown): value is number | null =>
  value === null ? amount.emptyWords !== undefined : Number.isSafeInteger(value) && (value as number) >= amount.min && (value as number) <= amount.max

/** One row of a question that asks for several things at once. `icon` names the grant icon the row wears. */
export interface QuestionChoice {
  readonly id: string
  readonly icon: string
  readonly message: string
  /** A line under the message, in the dimmer style: what the row reaches beyond its headline. */
  readonly detail?: string
  readonly warning?: boolean
  /** The switch starts on. */
  readonly on?: boolean
  /** The level the row is shown at, after any softening: a chip at the row's right edge says it, and a high or severe one is what makes a double-press button wait for a second press. */
  readonly risk?: RiskLevel
  /** A short label beside the message, such as the standard code the row is about. */
  readonly tag?: string
  /** The row has no switch: it states something rather than asks, always counts as on and is always in the answer. */
  readonly fixed?: boolean
  /** A number under the row that the person may change; the answer names it by the row's id (`QuestionResult.amounts`). */
  readonly amount?: QuestionAmount
}

/** One entry of a list the person picks exactly one of. */
export interface QuestionOption {
  readonly id: string
  readonly message: string
  readonly detail?: string
  /** A small badge at the entry's right edge: where it scores, or what it is. */
  readonly tag?: string
  /** The Web3 Score the entry is rated at, drawn as the shield at its right edge; `null` is `Not rated`, and absent draws none. */
  readonly score?: ScoreLevel | null
  readonly selected?: boolean
}

/** The asker's Web3 Score as the panel's header draws it: `level` null is `Not rated`, `by` the provider that judged. */
export interface QuestionBadge {
  readonly level: ScoreLevel | null
  readonly by?: string
  /** How the provider that judged the asker draws its verdict (`../../../trust/provider-look.ts`); absent when it draws nothing of its own. */
  readonly look?: ProviderLook
  /** The asker is an integration: what the Web3 Score providers say of it, drawn as the mark its row in Settings wears (`../../../trust/integration-mark.ts`). `level` and `by` are the mark's own. */
  readonly integration?: IntegrationMark
}

/** The fields of a spec that decide which buttons need two presses. */
export interface DoublePressSpec {
  readonly buttons: readonly string[]
  readonly doublePress?: readonly number[]
  readonly doublePressWhenRisky?: readonly number[]
  readonly doublePressNote?: string
  readonly choices?: readonly QuestionChoice[]
}

/** The ids of the rows that are on: the ones the person left on when `named` is given, the fixed ones always. */
export function onIds (choices: readonly QuestionChoice[], named: readonly string[] | undefined): readonly string[] {
  return choices.filter((choice) => choice.fixed === true || named?.includes(choice.id) === true).map((choice) => choice.id)
}

/** The rows that count as on: a fixed row, a row `on` set names, or (before the person has moved a switch) a row marked `on`. */
function rowsOn (choices: readonly QuestionChoice[], on: ReadonlySet<string> | undefined): readonly QuestionChoice[] {
  return choices.filter((choice) => choice.fixed === true || (on === undefined ? choice.on === true : on.has(choice.id)))
}

/**
 * The buttons that need two presses now: the spec's own `doublePress`, and each `doublePressWhenRisky` button while a
 * high or severe row is on. `on` is the ids the person has switched on; before they moved a switch it is undefined and
 * the rows marked `on` count. Read from the held spec, never from the page.
 */
export function liveDoublePress (spec: DoublePressSpec, on: ReadonlySet<string> | undefined): readonly number[] {
  const risky = spec.choices !== undefined && needsDoublePress(rowsOn(spec.choices, on).flatMap((choice) => choice.risk === undefined ? [] : [choice.risk]))
  return [...new Set([...(spec.doublePress ?? []), ...(risky ? spec.doublePressWhenRisky ?? [] : [])])].sort((a, b) => a - b)
}

const joinLabels = (labels: readonly string[]): string => labels.length < 3 ? labels.join(' or ') : `${labels.slice(0, -1).join(', ')} or ${labels[labels.length - 1] ?? ''}`

/**
 * The line above the buttons that says what to do: the caller's own note about its fixed double-press buttons, then
 * one for the buttons a risky row turned into double-press ones, named by their own labels. Empty when neither applies.
 */
export function doublePressNote (spec: DoublePressSpec, live: readonly number[]): string {
  const fromRows = live.filter((index) => !(spec.doublePress ?? []).includes(index) && (spec.doublePressWhenRisky ?? []).includes(index))
  const labels = fromRows.flatMap((index) => spec.buttons[index] === undefined ? [] : [spec.buttons[index] as string])
  const rows = labels.length === 0 ? '' : `Press ${joinLabels(labels)} twice: a high-risk row is on.`
  return [(spec.doublePress ?? []).length > 0 ? spec.doublePressNote ?? '' : '', rows].filter((line) => line !== '').join(' ')
}
