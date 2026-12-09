// What stands between a feed and a reference its caller did not upload here: the person's yes, on the sheet the browser draws, kept per caller, reference and network, or the mode's
// yes. The publisher (`../../publisher/`) calls it through `ConfirmTarget`. Feeds are the older codes' publish group the browser still answers itself; an upload is answered by
// the Swarm node's page, behind the gate's yes. Tied to Electron only through the question panel its caller hands in as `ask`.

import type { AnsweredByMode } from '../../../../standards/agent-modes.js'
import type { YesBook } from '../../../../main/announce/yes-book.js'
import type { QuestionResult, QuestionSpec } from '../../../../main/shell/question/question-spec.js'
import type { ConfirmTarget, NodeTarget, PublishCall } from '../../publisher/ports.js'
import type { SwarmPublishStats } from '../../publisher/stats.js'
import { unavailable } from '../../publisher/words.js'
import { NOT_NOW, PUBLISH, swarmTargetSheet } from './yes-sheet.js'

/** Puts a sheet to the person in the tab `sender` names. An abort answers as a way out. */
export type Ask = (sender: number | undefined, spec: QuestionSpec, signal: AbortSignal) => Promise<QuestionResult>

export interface ConfirmDeps {
  readonly ask: Ask
  /** The announcer's book of yes answers: one book, so a Delete of a site that retires its partitions retires every yes it gave. */
  readonly yes: YesBook
  readonly stats: SwarmPublishStats
  /** Whether the person's mode answers the sheet with its yes, so it is not asked and nothing is kept of the answer: `swarm-feed` is the one that asks before a feed is pointed at a reference not uploaded here. Absent, none is answered. */
  readonly answeredByMode?: AnsweredByMode
  /** How many times a partition of `caller` has been retired, as a Delete of the site does: a yes given before that is not one any more. Zero without it. */
  readonly retirementsOf?: (caller: string) => number
}

export function createConfirm (deps: ConfirmDeps): { readonly confirmTarget: ConfirmTarget } {
  const retired = (caller: string): number => deps.retirementsOf?.(caller) ?? 0
  /** The target sheets under way, so a caller that asks twice at once for one reference is asked once. */
  const asking = new Map<string, Promise<boolean>>()

  async function askedTarget (call: PublishCall, owner: string, reference: string, node: NodeTarget): Promise<boolean> {
    deps.stats.sheetAnswer('target-asked')
    const spec = swarmTargetSheet({ origin: call.origin, owner, reference, ...(node.shown === undefined ? {} : { ownNode: node.shown }) })
    const reply = await deps.ask(call.sender, spec, call.signal).catch((): QuestionResult => ({ response: NOT_NOW, checkboxChecked: false }))
    // A call that ended while the sheet was up is not an answer.
    if (call.signal.aborted) return unavailable('the call ended before anything was sent')
    if (reply.clicked !== true || reply.response !== PUBLISH) return false
    deps.yes.remember(call.caller, reference, retired(call.caller), node.network)
    return true
  }

  const confirmTarget: ConfirmTarget = async (call, owner, reference, node) => {
    if (deps.yes.has(call.caller, reference, retired(call.caller), node.network)) return true
    // The mode's yes is for this update alone: nothing goes in the book, so Manual asks about the same reference.
    if (deps.answeredByMode?.(call.caller, 'swarm-feed') === true) return true
    const key = `${call.caller}\n${reference}\n${node.network}`
    const running = asking.get(key)
    if (running !== undefined) return await running
    const sheet = askedTarget(call, owner, reference, node).finally(() => { asking.delete(key) })
    asking.set(key, sheet)
    return await sheet
  }

  return { confirmTarget }
}
