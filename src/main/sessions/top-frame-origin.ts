// Who a page's own message to main speaks for: the top frame's committed origin. The preloads that ask main about the
// page they run in (`permission-query-ipc.ts`, `../site-settings/webgpu-ask-ipc.ts`) take the site from here and never
// from the message, which the page writes.
import type { IpcMainInvokeEvent, WebContents } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'

/**
 * The committed origin of the top frame that sent `event`, which the page cannot set; undefined for a destroyed sender,
 * a frame that is not its top frame, and a frame destroyed under the call (reading it throws).
 */
export function topFrameOrigin (event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>): string | undefined {
  const contents = event.sender
  const frame = event.senderFrame
  if (contents.isDestroyed() || frame === null || frame !== contents.mainFrame) return undefined
  try {
    const origin: unknown = frame.origin
    return typeof origin === 'string' ? origin : undefined
  } catch {
    return undefined
  }
}

/**
 * The web origin of the document `contents` holds, or null when it holds no web page. Never read from the tab's address,
 * which may be a page still loading, or a document served without an origin of its own (a sandboxed upload).
 */
export function committedPageOrigin (contents: Pick<WebContents, 'isDestroyed' | 'mainFrame'>): string | null {
  try {
    return contents.isDestroyed() ? null : originFromSenderFrame(contents.mainFrame)
  } catch {
    return null
  }
}

/** The address of the document `contents` holds, empty when it cannot be read; `getURL()` can name a page still loading. */
export function committedPageUrl (contents: Pick<WebContents, 'isDestroyed' | 'mainFrame'>): string {
  try {
    return contents.isDestroyed?.() === true ? '' : contents.mainFrame.url
  } catch {
    return ''
  }
}
