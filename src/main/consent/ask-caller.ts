// What the three `*-prompt.ts` files share about the tab that asked: the
// question is drawn in that tab's panel, and its page is held where it is
// while the question is open. A caller with no tab known (an update found in
// the background) asks in the tab in front.
import { holdNavigation } from '../shell/navigation-hold.js'
import { askQuestion } from '../shell/question/ask-question.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { DialogCaller } from './request-grant.js'

const contentsOf = (caller: DialogCaller | undefined): object | undefined => caller?.contents?.() as object | undefined

/**
 * Asks in the calling tab's panel. An aborted signal, the given one or the caller's own, withdraws the question as a
 * cancel. So does another page in the tab (a step through its history passes the hold) for a caller that withdraws
 * nothing itself; one that does may be asking about a page that has not committed yet.
 */
export async function askCaller (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal): Promise<QuestionResult> {
  const signals = [signal, caller?.signal].filter((candidate): candidate is AbortSignal => candidate !== undefined)
  const withdrawn = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  const endOnNavigation = caller?.signal === undefined && caller?.unheld !== true
  return await askQuestion({ contents: contentsOf(caller) }, spec, { ...(endOnNavigation ? { endOnNavigation } : {}), ...(withdrawn === undefined ? {} : { signal: withdrawn }) })
}

/** Holds the calling tab's page until the returned release is called. */
export function holdCaller (caller: DialogCaller | undefined): () => void {
  if (caller?.unheld === true) return () => {}
  return holdNavigation(contentsOf(caller))
}
