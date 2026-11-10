// The question the person is asked before an integration reads a website for the first time: who asks, and the address in full. The address is
// the browser's own reading of it (a name already in its ASCII form, percent-encoded, with no fragment), so what is shown is what is sent.
import { askerWords, type Asker } from '../../agent-floor/asker-words.js'
import type { QuestionSpec } from '../../shell/question/question-spec.js'

/** Allow is kept in the profile; Not now, which is also what Escape and a closed question mean, is kept for the run. */
export const ALLOW = 0
export const NOT_NOW = 1

/** Who asks: the name its declaration gives, which the site that offered it chose, and that site, which the browser knows; the agent that comes with the browser by its own name. */
export type ReadCaller = Asker

export function readQuestion (caller: ReadCaller, url: URL): QuestionSpec {
  return {
    kind: 'consent',
    title: 'Read a web page?',
    message: `${askerWords(caller, 'An integration')} wants to read ${url.origin}. It will see the page as text, and the website will see the address below.`,
    detail: url.href,
    buttons: ['Allow', 'Not now'],
    cancelId: NOT_NOW,
    guarded: [ALLOW],
    risk: 'medium'
  }
}
