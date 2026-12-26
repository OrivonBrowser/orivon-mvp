// A page or worker of one loaded extension could otherwise call any handler
// under ANOTHER loaded extension's identity: the message names its own
// extension id, and nothing stops a page from naming another's, while every
// permission check of the router trusts that value.
// senderMatchesClaimedExtensionId derives the REAL id from the sender itself
// -- the SENDING frame's own `chrome-extension://<id>/` URL, never the
// top-level page's (an extension's page can embed another's in an iframe; its
// messages check against ITS id) -- so a mismatch is refused.
//
// A missing or non-string id is refused too: only the toolbar's own channel
// calls without one, and it never asks this check. Without this, a page of any
// loaded extension could send no id and reach a handler meant for the toolbar,
// impersonating whatever extension its arguments named.
import type { MessageSource } from '../extension-platform/policy.js'
import { extensionIdFromScope } from './extension-sw-preload-recovery.js'

export type MessageEvent = MessageSource

/** `frame.url`, or undefined when the frame is unavailable: `null` (already
 * destroyed by the time Electron reads `event.senderFrame`), or destroyed
 * between that read and this one (`.url` itself throws in that window). */
function frameUrl (frame: { url: string } | null): string | undefined {
  if (frame === null) return undefined
  try {
    return frame.url
  } catch {
    return undefined
  }
}

/** True only when the message names its OWN sender's extension id. A
 * missing or non-string id is refused (this doc's own header says why), and
 * so is any claim from a sender whose own URL is not
 * `chrome-extension://<id>/...`, or whose frame is missing or destroyed. */
export function senderMatchesClaimedExtensionId (event: MessageEvent, claimedExtensionId: string | undefined): boolean {
  if (typeof claimedExtensionId !== 'string' || claimedExtensionId.length === 0) return false
  const senderUrl = event.type === 'service-worker' ? event.serviceWorker.scope : frameUrl(event.senderFrame)
  if (senderUrl === undefined) return false
  const senderId = extensionIdFromScope(senderUrl)
  return senderId !== undefined && senderId === claimedExtensionId
}
