// Whether a feed may be pointed at a reference. One this caller got from a finished upload here was read, checked and said yes to as a folder; any
// other has not been seen by Orivon at all, so what builds the publisher decides (`ConfirmTarget`: it asks the person once for that caller and
// reference), and a no sends nothing.

import type { ConfirmTarget, NodeTarget, PublishCall, PublisherDeps } from './ports.js'

/** Asks whether `caller` may point the feed of `owner` at `reference`; true when the caller uploaded it, or the person said yes now or before. */
export type TargetCheck = (call: PublishCall, owner: string, reference: string, node: NodeTarget) => Promise<boolean>

export function createTargetCheck (deps: Pick<PublisherDeps, 'feeds'> & { readonly confirmTarget: ConfirmTarget }): TargetCheck {
  return async (call, owner, reference, node) => {
    if (await deps.feeds.uploaded(call.caller, reference)) return true
    return await deps.confirmTarget(call, owner, reference, node)
  }
}
