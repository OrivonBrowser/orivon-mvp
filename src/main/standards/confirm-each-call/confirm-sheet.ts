// The sheet that asks the person before a call of a function its group marks `confirmEachCall`: every word of it is the standard's own (the module's title, the
// group's `words`, `learns` and `privacy`) or the browser's, never the caller's. Pure over what it is given, so it is unit tested with no window.
import { riskLevelOf } from '../../consent/risk-scale.js'
import type { ConfirmedCall } from '../../../standards/registry.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'

/** The button numbers. The panel draws the way out first, and the main answer is the one that is not. */
export const NOT_NOW = 0
export const ALLOW = 1

export const TITLE = 'Allow this?'
export const CANNOT_BE_TAKEN_BACK = 'What it does may not be possible to take back.'

/** An address that would not fit a line is cut in the middle, so its start and its end are both seen. */
export function shortAddress (address: string): string {
  return address.length <= 28 ? address : `${address.slice(0, 14)}...${address.slice(-10)}`
}

/** Who asks, as the sheet's first words name them: the site (the panel's header names it), or the integration that makes the call for itself. */
export interface Asker {
  /** The site the call is for, as the panel names it; absent for an integration's own call. */
  readonly origin?: string
  /** The name the integration is installed under, for its own call; absent when it is not known. */
  readonly integration?: string
}

/** The sheet for one call: what the standard says the group does, the address the call names and what the integration learns. */
export function confirmSheet (confirmed: ConfirmedCall, asker: Asker): QuestionSpec {
  const who = asker.origin !== undefined ? 'This site' : asker.integration === undefined ? 'An integration' : `The integration ${asker.integration}`
  return {
    kind: 'consent',
    warning: true,
    title: TITLE,
    ...(asker.origin === undefined ? {} : { origin: asker.origin }),
    message: `${who} asks to: ${confirmed.words}. ${CANNOT_BE_TAKEN_BACK}`,
    detail: `What this tells about you: ${confirmed.privacy}`,
    facts: [
      `Standard: ${confirmed.title}`,
      ...(confirmed.address === undefined ? [] : [`Address: ${shortAddress(confirmed.address)}`]),
      `What the integration learns: ${confirmed.learns}`
    ],
    risk: riskLevelOf(confirmed.risk),
    buttons: ['Not now', 'Allow'],
    cancelId: NOT_NOW,
    guarded: [ALLOW],
    focus: NOT_NOW
  }
}
