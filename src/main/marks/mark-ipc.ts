// The one place a tab's `<orivon-mark>` watcher is heard. A message counts only from the top frame of a tab this shell shows, at
// an http(s) address, and its origin is read from that frame here, never from the message. What the shell does with a message
// is ./install-marks.ts's; what reaches the page goes through `sendToFrame`, which checks the page is still where it was.
import type { IpcMainEvent, WebContents } from 'electron'
import { originFromSenderFrame } from '../../broker/policy/origin.js'
import type { MarkFeedMessage, MarkSubject } from '../../trust/mark-draw.js'
import { readWatchMessage } from '../../trust/mark-draw.js'
import { MARK_FEED_CHANNEL, MARK_WATCH_CHANNEL } from '../channels.js'
import type { ShellWindow, WindowRegistry } from '../shell/window-registry.js'

/** Messages a tab may send per second. A page with every mark it may place sends a handful of subjects, one for each 64, and a press is spaced by the watcher. */
export const MESSAGES_PER_SECOND = 40

/** Who sent a message: a tab of a window of this shell, and the origin its top frame has right now. */
export interface MarkSender {
  readonly window: ShellWindow
  readonly tabId: string
  readonly contents: WebContents
  readonly origin: string
}

export interface MarkHandlers {
  readonly hello: (sender: MarkSender) => void
  readonly subjects: (sender: MarkSender, doc: string, items: readonly MarkSubject[]) => void
  readonly press: (sender: MarkSender, doc: string, slot: number) => void
}

export interface MarkIpc {
  on: (channel: string, listener: (event: IpcMainEvent, payload: unknown) => void) => unknown
  removeListener: (channel: string, listener: (event: IpcMainEvent, payload: unknown) => void) => unknown
}

/** At most `limit` calls for a key in each `windowMs`; a key that has gone quiet is forgotten. */
export function createLimiter (limit: number, windowMs: number, now: () => number = Date.now): (key: number) => boolean {
  const windows = new Map<number, { start: number, count: number }>()
  return (key) => {
    const at = now()
    if (windows.size > 256) for (const [other, entry] of windows) if (at - entry.start >= windowMs) windows.delete(other)
    const current = windows.get(key)
    if (current === undefined || at - current.start >= windowMs) {
      windows.set(key, { start: at, count: 1 })
      return true
    }
    if (current.count >= limit) return false
    current.count += 1
    return true
  }
}

/** Listens on MARK_WATCH_CHANNEL; returns the removal. */
export function installMarkWatchIpc (
  ipc: MarkIpc, windows: Pick<WindowRegistry, 'findTab'>, handlers: MarkHandlers,
  allow: (key: number) => boolean = createLimiter(MESSAGES_PER_SECOND, 1000)
): () => void {
  const listener = (event: IpcMainEvent, payload: unknown): void => {
    const frame = event.senderFrame
    // A subframe has no watcher; a message from one is not from this shell's preload.
    if (frame === null || frame !== event.sender.mainFrame) return
    if (!/^https?:/.test(frame.url)) return
    // Both the address and the origin Chromium computes, so a sandboxed document at a site's address is not that site.
    const origin = originFromSenderFrame(frame)
    if (origin === null) return
    const tab = windows.findTab(event.sender)
    if (tab === null) return
    const message = readWatchMessage(payload)
    if (message === undefined) return
    // A hello is sent once per document and turns the watcher on: a flood of subjects must not be able to use up its place.
    if (message.type !== 'hello' && !allow(event.sender.id)) return
    const sender: MarkSender = { window: tab.window, tabId: tab.tabId, contents: event.sender, origin }
    if (message.type === 'hello') handlers.hello(sender)
    else if (message.type === 'subjects') handlers.subjects(sender, message.doc, message.items)
    else handlers.press(sender, message.doc, message.slot)
  }
  ipc.on(MARK_WATCH_CHANNEL, listener)
  return () => { ipc.removeListener(MARK_WATCH_CHANNEL, listener) }
}

/** Sends `message` to the top frame of `contents`, only while that frame is still at `origin`. True when it was sent. */
export function sendToFrame (contents: WebContents, origin: string, message: MarkFeedMessage): boolean {
  try {
    if (contents.isDestroyed()) return false
    const frame = contents.mainFrame
    if (originFromSenderFrame(frame) !== origin) return false
    frame.send(MARK_FEED_CHANNEL, message)
    return true
  } catch {
    // A frame torn down mid-call has nobody to draw for.
    return false
  }
}
