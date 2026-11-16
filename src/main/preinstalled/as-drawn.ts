// The answer to the install question when nobody is there to give it: what pressing 'Add to browser' returns with every switch and number left
// as the question draws it. Any other question is declined, so a pre-installed site can be asked nothing it was not written for.
import { ADD_TO_BROWSER } from '../integrations/install-prompt.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import { onIds } from '../shell/question/question-rows.js'

/** The install question's own button; the only one this answers. */
const ADD_WORDS = 'Add to browser'

export function answerAsDrawn (spec: QuestionSpec): QuestionResult {
  if (spec.kind !== 'consent' || spec.buttons[ADD_TO_BROWSER] !== ADD_WORDS) return { response: spec.cancelId, checkboxChecked: false }
  const choices = spec.choices ?? []
  const amounts = Object.fromEntries(choices.flatMap((choice) => choice.amount === undefined ? [] : [[choice.id, choice.amount.value] as const]))
  return {
    response: ADD_TO_BROWSER,
    clicked: true,
    checkboxChecked: false,
    ...(spec.choices === undefined ? {} : { chosen: onIds(choices, choices.filter((choice) => choice.on === true).map((choice) => choice.id)) }),
    ...(Object.keys(amounts).length === 0 ? {} : { amounts })
  }
}
