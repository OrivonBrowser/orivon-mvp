// What the three `*-prompt.ts` files share about the tab that asked: the
// question is drawn in that tab's panel, and its page is held where it is
// while the question is open. A caller with no tab known (an update found in
// the background) asks in the tab in front.
import { onDocumentReplaced } from '../../broker/transport/page-leaving.js'
import { holdNavigation } from '../shell/navigation-hold.js'
import { askQuestion, type AskOptions } from '../shell/question/ask-question.js'
import type { QuestionResult, QuestionSpec } from '../shell/question/question-spec.js'
import type { DialogCaller } from './request-grant.js'

const contentsOf = (caller: DialogCaller | undefined): object | undefined => caller?.contents?.() as object | undefined

/** The web contents id of the calling tab, or undefined when the caller names no tab. */
export function tabIdOf (caller: DialogCaller | undefined): number | undefined {
  const id = (contentsOf(caller) as { readonly id?: unknown } | undefined)?.id
  return typeof id === 'number' ? id : undefined
}

/**
 * Asks in the calling tab's panel. An aborted signal, the given one or the caller's own, withdraws the question as a
 * cancel. So does another page in the tab (a step through its history passes the hold) for a caller that withdraws
 * nothing itself; one that does may be asking about a page that has not committed yet. `follow` is `AskOptions.follow`:
 * the asker's way to change the question while it is open.
 */
export async function askCaller (caller: DialogCaller | undefined, spec: QuestionSpec, signal?: AbortSignal, follow?: AskOptions['follow']): Promise<QuestionResult> {
  const signals = [signal, caller?.signal].filter((candidate): candidate is AbortSignal => candidate !== undefined)
  const withdrawn = signals.length > 1 ? AbortSignal.any(signals) : signals[0]
  const endOnNavigation = caller?.signal === undefined && caller?.unheld !== true
  return await askQuestion({ contents: contentsOf(caller) }, spec, {
    ...(endOnNavigation ? { endOnNavigation } : {}),
    ...(withdrawn === undefined ? {} : { signal: withdrawn }),
    ...(follow === undefined ? {} : { follow })
  })
}

/** Holds the calling tab's page until the returned release is called. */
export function holdCaller (caller: DialogCaller | undefined): () => void {
  if (caller?.unheld === true) return () => {}
  return holdNavigation(contentsOf(caller))
}

/** Aborts `signal` when the calling tab's page is replaced or the tab goes; `dispose` stops listening. */
export interface CallerWatch {
  readonly signal: AbortSignal
  dispose (): void
}

type EndEvent = 'did-navigate' | 'destroyed'
type Watchable = {
  once: (event: EndEvent, listener: () => void) => unknown
  on: (event: EndEvent, listener: () => void) => unknown
  removeListener: (event: EndEvent, listener: () => void) => unknown
  isDestroyed?: () => boolean
}

/**
 * Watches the calling tab for the end of the page that asked, as `askQuestion` does for a question it shows: a new page in the
 * tab, or the tab's contents going away. A caller with no tab known, or with contents that cannot be watched, never ends.
 * Given the `origin` the question is about, a new page ends it only when the tab is no longer on that origin: the page of a
 * load just started commits under it, and that commit is not the person leaving.
 */
export function watchCaller (caller: DialogCaller | undefined, origin?: string): CallerWatch {
  const controller = new AbortController()
  const contents = contentsOf(caller) as Watchable | undefined
  if (contents === undefined || typeof contents.once !== 'function') return { signal: controller.signal, dispose: () => {} }
  const end = (): void => { controller.abort() }
  const moved = (): void => { if (caller?.stillOn(origin ?? '') === false) end() }
  const onNewPage = origin === undefined ? end : moved
  if (typeof contents.isDestroyed === 'function' && contents.isDestroyed()) end()
  // An error page that takes the page's place ends the question too.
  const unwatch = onDocumentReplaced(contents, onNewPage)
  contents.once('destroyed', end)
  return {
    signal: controller.signal,
    dispose: () => {
      unwatch()
      contents.removeListener('destroyed', end)
    }
  }
}
