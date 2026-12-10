// The notice that tells the person why nothing was sent, drawn by the browser over the tab that asked. It is shown at most once in a while for one
// site, so a page that asks in a loop cannot fill the screen with it; the words also go back to the caller as the error's message.

import { noticeSheet } from './yes-sheet.js'
import type { Notify } from '../../publisher/batch-pick.js'
import type { PublisherDeps } from '../../publisher/ports.js'
import type { QuestionResult, QuestionSpec } from '../../../../main/shell/question/question-spec.js'

/** Puts a sheet to the person in the tab `sender` names. An abort answers as a way out. */
export type Ask = (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>

const NOTICE_EVERY_MS = 10 * 60_000

export function createNotifier (deps: Pick<PublisherDeps, 'now' | 'stats'> & { readonly ask: Ask }): Notify {
  const last = new Map<string, number>()
  return (call, words) => {
    const before = last.get(call.caller)
    if (before !== undefined && deps.now() - before < NOTICE_EVERY_MS) return
    last.set(call.caller, deps.now())
    deps.stats.sheetAnswer('notice')
    // Not tied to the call: the call ends with the words at once and the person reads the notice at their own pace.
    void deps.ask(call.sender, noticeSheet(words, call.origin), new AbortController().signal).catch(() => {})
  }
}
