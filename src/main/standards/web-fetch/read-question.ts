// The question the person is asked before an integration reads a website for the first time: who asks, and the address in full. The address is
// the browser's own reading of it (a name already in its ASCII form, percent-encoded, with no fragment), so what is shown is what is sent.
import type { QuestionSpec } from '../../shell/question/question-spec.js'

/** The longest name of a caller the question repeats. */
const MAX_NAME = 80

/** Allow is kept in the profile; Not now, which is also what Escape and a closed question mean, is kept for the run. */
export const ALLOW = 0
export const NOT_NOW = 1

/** Who asks: the name its declaration gives, which the site that offered it chose, and that site, which the browser knows. */
export interface ReadCaller {
  readonly name: string
  readonly site?: string
}

export function readQuestion (caller: ReadCaller, url: URL): QuestionSpec {
  const name = caller.name.trim() === '' ? 'An integration' : caller.name.trim().slice(0, MAX_NAME)
  const from = caller.site === undefined ? '' : ` from ${caller.site}`
  return {
    kind: 'consent',
    title: 'Read a web page?',
    message: `${name}${from} wants to read ${url.origin}. It will see the page as text, and the website will see the address below.`,
    detail: url.href,
    buttons: ['Allow', 'Not now'],
    cancelId: NOT_NOW,
    guarded: [ALLOW],
    risk: 'medium'
  }
}
