// The name a Web3 Score provider is shown by. A provider names itself in the description it publishes, which is text it
// chose, and that name credits its verdicts and its marks on every surface; so a name that would pass for the browser's, or
// for another provider the person has on, is shown with who said it. Pure. The provider Orivon ships is the caller's to tell
// by its row's id and address (../main/browsing/mixed-score-client.ts) and never passes through here: its own name holds the browser's.

import { drawnAs } from './reserved-words.js'

/** The longest name a provider gives itself (`parseDescriptor`), which a qualified name stays within. */
export const MAX_PROVIDER_NAME = 80
/** What follows a name that would pass for the browser's or another provider's, and the short form of it for a place with little room. */
export const QUALIFIER = ' (as it names itself)'
export const QUALIFIER_SHORT = ' (self-named)'
/** What the browser's own name draws as; no provider but the browser is called by it, or by a name that holds it. */
const BROWSER = drawnAs('Orivon').filter((form) => form !== '')

/**
 * `given`, the name a provider gave itself, or that name with "(as it names itself)" after it when it holds the browser's name or
 * draws as the name of another provider the person has on (`others`: the names their rows give). Drawing as is read as
 * `reservedWordsIn` reads a label, so a lookalike letter, a case or a space makes no second name.
 */
export function providerNameShown (given: string, others: readonly string[]): string {
  const read = drawnAs(given).filter((form) => form !== '')
  const claimsBrowser = read.some((form) => BROWSER.some((own) => form.includes(own)))
  const claimsOther = others.some((other) => drawnAs(other).some((form) => form !== '' && read.includes(form)))
  if (!claimsBrowser && !claimsOther) return given
  return `${Array.from(given).slice(0, MAX_PROVIDER_NAME - QUALIFIER.length).join('').trim()}${QUALIFIER}`
}
