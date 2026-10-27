// The page that asked, as a question about it needs to know it: built from the sending WebContents, never from a
// payload. Shared by `app.requestGrant` and `use.request`, whose questions are drawn in the asking tab's panel.

import { callerKeyFromSenderFrame } from '../policy/origin.js'
import type { RequestGrantCaller } from './control-ctx.js'
import type { ControlEvent } from './relay/port-transport.js'

/**
 * Both closures re-read `event.sender` live, whenever the dialog calls them (A153), never a value captured here. `id` is
 * `event.sender` itself: a stable per-tab identity for `PendingGrantRequests`, where the closures are new on every call.
 * `windowForSender`, when given, resolves the window holding the tab; omitted, a dialog shows unparented.
 */
export function senderCaller (event: ControlEvent, windowForSender?: (sender: unknown) => unknown): RequestGrantCaller {
  return {
    window: () => windowForSender?.(event.sender),
    stillOn: (checkedOrigin) => !event.sender.isDestroyed() && callerKeyFromSenderFrame(event.sender.mainFrame) === checkedOrigin,
    id: event.sender,
    contents: () => event.sender
  }
}
