// Whether a feed may be pointed at a reference. One this caller got from a finished upload here was read, checked and said yes to as a folder; any
// other has not been seen by Orivon at all, so the person is asked once for that caller and reference, and a Not now sends nothing.

import type { QuestionResult } from '../../../main/shell/question/question-spec.js'
import type { NodeTarget, PublishCall, PublisherDeps } from './ports.js'
import { unavailable } from './words.js'
import { NOT_NOW, PUBLISH, swarmTargetSheet } from '../main/publishing/yes-sheet.js'

/** Asks whether `caller` may point the feed of `owner` at `reference`; true when the person said yes now or before, or the caller uploaded it. */
export type TargetCheck = (call: PublishCall, owner: string, reference: string, node: NodeTarget) => Promise<boolean>

export function createTargetCheck (deps: PublisherDeps): TargetCheck {
  /** The sheets under way, so a caller that asks twice at once for one reference is asked once. */
  const asking = new Map<string, Promise<boolean>>()
  const retired = (caller: string): number => deps.retirementsOf?.(caller) ?? 0

  async function asked (call: PublishCall, owner: string, reference: string, node: NodeTarget): Promise<boolean> {
    deps.stats.sheetAnswer('target-asked')
    const spec = swarmTargetSheet({ origin: call.origin, owner, reference, ...(node.shown === undefined ? {} : { ownNode: node.shown }) })
    const reply = await deps.ask(call.sender, spec, call.signal).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
    // A call that ended while the sheet was up is not an answer.
    if (call.signal.aborted) return unavailable('the call ended before anything was sent')
    if (reply.clicked !== true || reply.response !== PUBLISH) return false
    deps.yes.remember(call.caller, reference, retired(call.caller), node.network)
    return true
  }

  return async (call, owner, reference, node) => {
    if (await deps.feeds.uploaded(call.caller, reference)) return true
    if (deps.yes.has(call.caller, reference, retired(call.caller), node.network)) return true
    // The mode's yes is for this update alone: nothing goes in the book, so Manual asks about the same reference.
    if (deps.answeredByMode?.(call.caller, 'swarm-feed') === true) return true
    const key = `${call.caller}\n${reference}\n${node.network}`
    const running = asking.get(key)
    if (running !== undefined) return await running
    const sheet = asked(call, owner, reference, node).finally(() => { asking.delete(key) })
    asking.set(key, sheet)
    return await sheet
  }
}
