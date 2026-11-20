// An answer a provider gave that is not in the form the standard defines, and a call the router ended by a rule of the standard, counted for the report
// (orivon://report) by the code and the function it was about: never the value, the provider or the caller. Plain TypeScript.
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

/**
 * Notes that an ask for a code of `moduleCode` was refused because the person switched its standard off (Settings > Integrations > Standards): a call a held grant would
 * have let through, or a request for the code. Counted like `noteWrongForm`, by the standard only: never the site, the integration or the code as it was asked.
 */
export function noteSwitchedOff (moduleCode: string): void {
  const official = Object.hasOwn(OFFICIAL_MODULE_SHA256, moduleCode)
  noteProblem({
    area: 'standards',
    summary: official ? `An ask for ${moduleCode} was refused because its standard is switched off.` : 'An ask for an installed standard was refused because it is switched off.',
    code: 'standard-off'
  })
}

const REFUSALS = {
  'argument-form': { official: (code: string, fn: string) => `A call of ${fn} of ${code} was refused for an argument the standard does not allow.`, other: 'A call of an installed standard was refused for an argument it does not allow.' },
  'sole-answerer': { official: (code: string, fn: string) => `A call of ${fn} of ${code} ended at its first provider, which the standard lets alone answer.`, other: 'A call of an installed standard ended at its first provider, which it lets alone answer.' },
  'first-cannot-answer': { official: (code: string, fn: string) => `A call of ${fn} of ${code} ended at its first provider, which is on the person's list but cannot answer.`, other: "A call of an installed standard ended at its first provider, which is on the person's list but cannot answer." }
} as const

/**
 * Notes that the router ended a call of `fn` of `code` by a rule of the standard rather than an answer: `argument-form` for an argument refused before any provider was asked,
 * `sole-answerer` for a call that ended at the first provider of its key although another could have been asked, `first-cannot-answer` for one that ended at a row of the person's list that is revoked, stopped,
 * passed over for failing or asking, and so asked nothing. Counted like `noteWrongForm`: never the arguments, the provider or the caller.
 */
export function noteRefusedCall (code: string, fn: string, kind: keyof typeof REFUSALS): void {
  const words = REFUSALS[kind]
  noteProblem({ area: 'standards', summary: Object.hasOwn(OFFICIAL_MODULE_SHA256, code) ? words.official(code, fn) : words.other, code: kind })
}
