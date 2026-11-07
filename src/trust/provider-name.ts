// The name a Web3 Score provider is shown by. A provider names itself in the description it publishes, which is text it
// chose, and that name credits its verdicts and its marks on every surface; so a name that would pass for the browser's, or
// for another provider the person has on, is shown with who said it. Pure. The provider Orivon ships is the caller's to tell
// by its row's id and address (../main/browsing/mixed-score-client.ts) and never passes through here: its own name holds the browser's.

import { drawnLine } from '../standards/decoders/hidden-characters.js'
import { drawnAs } from './reserved-words.js'

/** The longest name a provider gives itself (`parseDescriptor`). */
export const MAX_PROVIDER_NAME = 80
/** The most a qualified name draws as: the smallest cap any reader of it keeps (the question sheet's badge and the confirmation sheet's asker cut a provider at 60), so none of them cuts the qualifier away. */
export const MAX_QUALIFIED_NAME = 60
const CUT_MARK = '...'
/** What follows a name that would pass for the browser's or another provider's, and the short form of it for a place with little room. */
export const QUALIFIER = ' (as it names itself)'
export const QUALIFIER_SHORT = ' (self-named)'
/** What the browser's own name draws as; no provider but the browser is called by it, or by a name that holds it. */
const BROWSER = drawnAs('Orivon').filter((form) => form !== '')

/**
 * `given`, the name a provider gave itself, or that name with "(as it names itself)" after it when it holds the browser's name or
 * draws as the name of another provider the person has on (`others`: the names their rows give). Drawing as is read as
 * `reservedWordsIn` reads a label, so a lookalike letter, a case or a space makes no second name. The qualified name is written as it is drawn
 * and holds the qualifier whole within `MAX_QUALIFIED_NAME` characters, whatever the name is made of.
 */
export function providerNameShown (given: string, others: readonly string[]): string {
  const read = drawnAs(given).filter((form) => form !== '')
  const claimsBrowser = read.some((form) => BROWSER.some((own) => form.includes(own)))
  const claimsOther = others.some((other) => drawnAs(other).some((form) => form !== '' && read.includes(form)))
  if (!claimsBrowser && !claimsOther) return given
  return `${nameBeforeQualifier(given)}${QUALIFIER}`
}

/**
 * A line that holds a provider's name cut in two at its qualifier: what comes before it (ending in the space that opens it), and the qualifier
 * with whatever follows it on the line (the bracket that closes `Operation L4 (...)`). Undefined when the line holds no qualifier. A surface
 * that has to break a line draws the second part unbroken, so the qualifier is read whole however the name before it is wrapped.
 */
export function splitQualifier (line: string): { readonly before: string, readonly qualifier: string } | undefined {
  const at = line.lastIndexOf(QUALIFIER)
  return at === -1 ? undefined : { before: line.slice(0, at + 1), qualifier: line.slice(at + 1) }
}

/**
 * `given` as one line, as it is drawn (runs of white space shrunk to one space, a character that draws as nothing or as a blank spelled as
 * `\u{...}`), cut with a cut mark so that the name and the qualifier together stay within `MAX_QUALIFIED_NAME` drawn characters. Cutting the
 * drawn form, not the characters sent, is what keeps a reader that spells the name, or one that draws a run of spaces as one, from cutting the
 * qualifier off the end.
 */
function nameBeforeQualifier (given: string): string {
  return drawnLine(given, MAX_QUALIFIED_NAME - QUALIFIER.length, CUT_MARK)
}
