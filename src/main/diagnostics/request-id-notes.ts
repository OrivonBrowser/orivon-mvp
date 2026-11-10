// A request a page sent under an id it still had open, counted for the report (orivon://report) by the method it used: never the id, the page or the code asked for.
// Diagnostics folds the notes of one summary into a count.
import { noteProblem } from './problem-hook.js'

export function noteReusedRequestId (method: 'use.call' | 'use.stream'): void {
  noteProblem({ area: 'broker', summary: `A page sent ${method} under a request id it still had open; the request was refused.`, code: 'request-id-reused' })
}
