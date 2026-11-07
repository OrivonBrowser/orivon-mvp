// An answer a provider gave that is not in the form the standard defines, counted for the report (orivon://report) by the code and the function it was about:
// never the value, the provider or the caller. Plain TypeScript.
import { OFFICIAL_MODULE_SHA256 } from '../../standards/official/index.js'
import { noteProblem } from '../diagnostics/problem-hook.js'

/**
 * Notes that a provider's answer to `fn` of `code` broke the form its standard declares (an amount that is not a hexadecimal quantity, a field of the wrong kind).
 * Diagnostics folds the notes of one summary into a count. An official standard is named with its function; one an installed integration brought is not, because its code
 * carries the name of whoever defined it and its functions are its own words.
 */
export function noteWrongForm (code: string, fn: string): void {
  const official = Object.hasOwn(OFFICIAL_MODULE_SHA256, code)
  noteProblem({
    area: 'standards',
    summary: official ? `A provider answered ${fn} of ${code} in a form the standard does not allow.` : 'A provider answered a call of an installed standard in a form it does not allow.',
    code: 'answer-form'
  })
}
