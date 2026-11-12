// Which origins a page was answered for with a file from a mount nothing checked, since the workers of the origin were last taken
// off. An allowed app that runs where websites run keeps its service workers through a change of the source its site loads from,
// and a worker that keeps what it fetches holds, once the person has said yes to a server, that server's pages in its cache.
// `../../main/verifier/choice-workers.ts` reads this at the next change of source and takes the workers and caches off then.
// Memory only: a restart serves an app that is not pinned live again, which takes its workers and caches off before anything is
// answered (`../../main/sessions/website-workers.ts`), and an app served from its pin meets nothing a server sent.

import { originFromUrl } from '../../broker/policy/origin.js'

const answered = new Set<string>()

/** A page of `origin` was answered with a file from a mount nothing checked. */
export function noteUncheckedAnswer (origin: string): void {
  const key = originFromUrl(origin)
  if (key !== null) answered.add(key)
}

/** Whether one was since the last call, which forgets it; a caller that cannot act on it puts it back with `noteUncheckedAnswer`. */
export function takeUncheckedAnswer (origin: string): boolean {
  const key = originFromUrl(origin)
  return key !== null && answered.delete(key)
}

/** `origin` is no longer served: whatever a server's files left in its workers' caches goes at the next serving. */
export function forgetUncheckedAnswers (origin: string): void {
  const key = originFromUrl(origin)
  if (key !== null) answered.delete(key)
}
