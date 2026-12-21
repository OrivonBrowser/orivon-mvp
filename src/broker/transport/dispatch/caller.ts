// The calling tab as a dialog needs to know it, built from the request's own event (A146, A153). Both closures re-read
// `event.sender` live, whenever a dialog actually calls them, never a value captured when the request arrived: a page can
// navigate its tab away, or close it, at any point during the wait for an answer. `id` is `event.sender` itself, a stable
// per-tab identity that the closures, new on every call, are not.

import { callerKeyFromSenderFrame } from '../../policy/origin.js'
import type { ControlEvent } from '../relay/port-transport.js'
import type { RequestGrantCaller } from '../ipc-validation.js'

export function callerOf (event: ControlEvent, windowForSender?: (sender: unknown) => unknown): RequestGrantCaller {
  return {
    window: () => windowForSender?.(event.sender),
    stillOn: (checkedOrigin) => !event.sender.isDestroyed() && callerKeyFromSenderFrame(event.sender.mainFrame) === checkedOrigin,
    id: event.sender,
    contents: () => event.sender
  }
}
