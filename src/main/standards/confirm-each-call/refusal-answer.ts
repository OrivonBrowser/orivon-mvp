// What a call the gate did not let through is answered with, when its function's result says a refusal as a verdict (`ConfirmedCall.refusal`): the verdict of the check
// before publishing or the person's Not now, with the detail a caller can act on (the paths to leave out, the kinds of finding, why the content was not scanned). Pure over
// what it is given. A function whose result has no such choice, or not the word the refusal needs, is refused with an error as ever.
import type { ConfirmedCall } from '../../../standards/registry.js'
import type { PublishVerdict } from '../../publish-scan/gate.js'

/** The most paths a verdict names, and the longest path: what a standard that says them declares (the router checks the answer against the standard's own shape). */
export const MAX_VERDICT_PATHS = 100
export const MAX_VERDICT_PATH = 1024

/** Why a call was not let through: the check before publishing held the content back, or the person said Not now (or closed the question). */
export type Refused =
  | { readonly by: 'check', readonly verdict: Exclude<PublishVerdict, { readonly ok: true }> }
  | { readonly by: 'person' }

/** The check's own words for a check that could not run: its reason, in the words a result may carry. */
const UNREADABLE = 'unavailable'

/**
 * The value the call ends with, or undefined when the function's result cannot say this refusal. `detail` is whether the caller is the site whose content was checked: only
 * that site is told the paths, the kinds of finding or why the content was not read; any other caller, such as an integration in the site's chain, gets the bare verdict.
 */
export function refusalAnswer (confirmed: ConfirmedCall, refused: Refused, detail: boolean): Readonly<Record<string, unknown>> | undefined {
  const form = confirmed.refusal
  if (form === undefined) return undefined
  const word = refused.by === 'person' ? 'declined' : refused.verdict.answer
  if (!form.verdicts.includes(word)) return undefined
  if (refused.by === 'person' || !detail) return { verdict: word }
  const { verdict } = refused
  switch (verdict.answer) {
    case 'exclude': {
      const paths = verdict.exclude.filter((path) => path.length <= MAX_VERDICT_PATH).slice(0, MAX_VERDICT_PATHS)
      return form.fields.includes('paths') ? { verdict: word, paths } : { verdict: word }
    }
    case 'ask-agent': {
      const kinds = [...new Set(verdict.findings.map((finding) => finding.kind))]
      return form.fields.includes('kinds') ? { verdict: word, kinds } : { verdict: word }
    }
    case 'dismissed': return { verdict: word }
    case 'unscanned': {
      const reason = form.reasons.includes(verdict.reason) ? verdict.reason : form.reasons.includes(UNREADABLE) ? UNREADABLE : undefined
      return form.fields.includes('reason') && reason !== undefined ? { verdict: word, reason } : { verdict: word }
    }
  }
}
