// The name a Web3 Score provider is shown by. A provider names itself in the description it publishes, which is text it
// chose, and that name credits its verdicts and its marks on every surface; so a name that would pass for the browser's, or
// for another provider the person has on, is shown with who said it. Pure. A provider of a package the build lists is the caller's to tell
// by its source being marked `listed` (`ScoreSource` in ./score-mix.ts, as ../main/browsing/mixed-score-client.ts reads it) and never passes
// through here: its name may hold the browser's.

import { drawnLine, MARK_RUN } from '../standards/decoders/hidden-characters.js'
import { drawnAs } from './reserved-words.js'

/** The longest name a provider gives itself (`parseDescriptor`). */
export const MAX_PROVIDER_NAME = 80
/** The most a qualified name draws as: the smallest cap any reader of it keeps (the question sheet's badge and the confirmation sheet's asker cut a provider at 60), so none of them cuts the qualifier away. */
export const MAX_QUALIFIED_NAME = 60
const CUT_MARK = '...'
/** What follows a name that would pass for the browser's or another provider's, and the short form of it for a place with little room. */
export const QUALIFIER = ' (as it names itself)'
export const QUALIFIER_SHORT = ' (self-named)'
/** Symbols, modifier symbols, mathematical symbols and the other numbers (a trademark sign, a superscript digit): `drawnAs` folds each into letters, so "Kann(TM)" reads "kanntm". */
const SYMBOLS = /[\p{So}\p{Sk}\p{Sm}\p{No}]/gu
/** The fewest letters of another provider's drawn name that a name must hold to claim it: a short name would otherwise be held by every name that has its letters in a row. */
const MIN_HELD_LETTERS = 4

/**
 * Every way `name` reads for a claim: as `drawnAs` reads it, and as it reads with its symbols and other numbers removed first. `drawnAs` itself keeps them, so the words a label may not spell still read "Web\u00b3" as web3.
 * Every "l" is read as an "i", as `reservedWordsIn` does, since a capital I, a "1" and a "|" stand for either.
 */
const claimReadings = (name: string): string[] => [...new Set([...drawnAs(name), ...drawnAs(name.replace(SYMBOLS, ''))].map((form) => form.replaceAll('l', 'i')))].filter((form) => form !== '')

/** What the browser's own name draws as; no provider but the browser is called by it, or by a name that holds it. */
const BROWSER = claimReadings('Orivon')

/**
 * `given`, the name a provider gave itself, or that name with "(as it names itself)" after it when it holds the browser's name, draws as the
 * name of another provider the person has on (`others`: the names their rows give), or holds the whole drawn name of one of four letters or
 * more ("Kann Official"). Drawing as is read as `reservedWordsIn` reads a label, so a lookalike letter, a case, a space or a trademark sign
 * makes no second name. The qualified name is written as it is drawn and holds the qualifier whole within `MAX_QUALIFIED_NAME` characters,
 * whatever the name is made of.
 */
export function providerNameShown (given: string, others: readonly string[]): string {
  const read = claimReadings(given)
  const claimsBrowser = read.some((form) => BROWSER.some((own) => form.includes(own)))
  const claimsOther = others.some((other) => claimReadings(other).some((theirs) => read.some((form) => form === theirs || ([...theirs].length >= MIN_HELD_LETTERS && form.includes(theirs)))))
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
 * A provider's name as one line a person reads before a decision, cut with `ending` so that it stays within `max` drawn characters: runs of white space
 * shrunk to one space, a character that draws as nothing or as a blank spelled as `\u{...}`, a run of combining marks cut to three, and the cut made on
 * the drawn form and never inside a spelling. Counting the drawn form, not the characters sent, is what keeps padding from reaching the cut and a cut
 * from taking the qualifier off the end. `max` may be infinite, for the whole name on one line.
 */
export const providerLine = (name: string, max: number, ending = CUT_MARK): string => drawnLine(name.replace(MARK_RUN, '$1'), max, ending)

const nameBeforeQualifier = (given: string): string => providerLine(given, MAX_QUALIFIED_NAME - QUALIFIER.length)
