// What a message says about who sent it, read once and before any wait: a frame can be gone a moment later.
import type { IpcMainEvent, IpcMainInvokeEvent, IpcMainServiceWorkerEvent, IpcMainServiceWorkerInvokeEvent, Session } from 'electron'
import { extensionPolicy } from './policy.js'
import { isSandboxPageUrl } from './sandbox-pages.js'

export type CallEvent = IpcMainInvokeEvent | IpcMainServiceWorkerInvokeEvent
export type NoticeEvent = IpcMainEvent | IpcMainServiceWorkerEvent

export interface FrameAddress {
  readonly url: string
  readonly origin: string
}

/** Undefined when the frame is gone. */
export function frameAddress (event: IpcMainEvent | IpcMainInvokeEvent): FrameAddress | undefined {
  try {
    const frame = event.senderFrame
    return frame === null ? undefined : { url: frame.url, origin: frame.origin }
  } catch {
    return undefined
  }
}

export function sessionOf (event: CallEvent | NoticeEvent): Session | undefined {
  try {
    return event.type === 'service-worker' ? event.session : event.sender.session
  } catch {
    return undefined
  }
}

export function isFromExtension (event: CallEvent | NoticeEvent, extensionId: string | undefined): boolean {
  try {
    return extensionPolicy().senderIs(event, extensionId)
  } catch {
    return false
  }
}

/** A sandboxed page runs at its extension's own address here, and gets none of its powers. */
export function isSandboxed (manifest: unknown, url: string): boolean {
  const pages = (manifest as { sandbox?: { pages?: string[] } } | undefined)?.sandbox?.pages
  return isSandboxPageUrl(pages, url)
}
