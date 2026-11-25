// What the body of a series sheet is, as data: every transaction of a site's series, one step each, so that one confirmation shows all of them.
// The reading, the screening, the contract score, the conditions and the gas limit are written by main from the bytes it prepared; the site's
// own words (its title, a step's label) are the only text a site chose. Types and limits only: the cleaning is `confirm-spec.ts`'s.
import type { RiskLevel } from '../../consent/risk-scale.js'
import type { ConfirmExplained, ConfirmFacts, OperationScore } from './confirm-spec.js'

/** The most steps a series has. A sheet draws every step it is given, so a series of more is refused before a person is asked, never cut to fit. */
export const MAX_SERIES_STEPS = 8

/** The most conditions a step lists; the wire shape allows the same. */
export const MAX_STEP_CHECKS = 4

/** How many rows of a step's reading the sheet keeps, and how long a row's value may be. */
export const MAX_STEP_ROWS = 12
export const MAX_STEP_ROW_VALUE = 400

/** One transaction of the series, in the order it is sent. */
export interface SeriesStepView {
  /** Its place in the series, from 1: set by the sheet from the order, never taken from the caller. */
  readonly number: number
  /** What the decoder read from the step's own bytes, and the warnings its screening raised: the shell's reading, with the rows the request holds drawn as the request's. */
  readonly facts: ConfirmFacts
  /** The step's own risk; the sheet is never shown at a lower one than the highest of its steps. */
  readonly risk: RiskLevel
  /** The score of the contract the step calls. */
  readonly score: OperationScore
  /** What a Web3 Score provider says the call does, drawn as the provider's, apart from the reading and the chips. */
  readonly explained?: ConfirmExplained
  /** The site's own words for the step: drawn as the site's, never as the shell's. */
  readonly label?: string
  /** What must still hold when the step is reached, one line in the shell's words for each condition, in order. */
  readonly checks: readonly string[]
  /** The gas limit the step is signed with, in the shell's words. */
  readonly gas: string
}

/** The page of the Account that signs, as the host serves it: the same pair an integration body names. */
export interface SeriesPanel {
  readonly origin: string
  readonly path: string
}

export interface SeriesBody {
  readonly kind: 'series'
  /** The site's own words for the whole series: drawn as the site's. */
  readonly title?: string
  readonly steps: readonly SeriesStepView[]
  /** The panel of the Account that signs, set by main from the Account's own row when it declares one: the sheet lays it under the steps, as it lays it under an integration body. */
  readonly panel?: SeriesPanel
}
