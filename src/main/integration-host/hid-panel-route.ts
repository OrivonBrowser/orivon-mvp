// Which panels may be asked a device or camera question. `navigator.hid.requestDevice()` and `getUserMedia()` reach the session, not the page,
// so the session's listener finds the page here: only a panel the confirmation sheet has placed and shows is served, and only for its top
// frame. The hidden host, a frame inside a panel and a panel the sheet has hidden or closed get a cancel or a no.
import { webContents } from 'electron'
import type { WebContents, WebFrameMain } from 'electron'
import type { DeviceStrip } from '../sessions/integration-hid.js'

export interface PanelEntry {
  /** The panel's view is in the window and shown now. */
  readonly placed: () => boolean
  /** Draws a USB device question in the sheet the panel is placed in; absent for a panel whose sheet draws none. */
  readonly strip?: DeviceStrip
  /** The browser has just answered the panel's camera request: the sheet says the camera is on. Absent for a panel that may not use the camera. */
  readonly cameraOn?: () => void
}

const panels = new Map<WebContents, PanelEntry>()

/** Serves `contents` until the returned function is called. */
export function servePanel (contents: WebContents, entry: PanelEntry): () => void {
  panels.set(contents, entry)
  return () => { if (panels.get(contents) === entry) panels.delete(contents) }
}

/** The entry of the placed panel `contents` is, for a request that says whether its frame is the top one; undefined for anyone else. */
export function placedPanelOf (contents: WebContents | null | undefined, topFrame: boolean): PanelEntry | undefined {
  if (contents === null || contents === undefined || !topFrame || contents.isDestroyed()) return undefined
  const entry = panels.get(contents)
  return entry?.placed() === true ? entry : undefined
}

/** `placedPanelOf` for a request that names its frame, as `select-hid-device` does. */
export function placedPanelOfFrame (frame: WebFrameMain | null): PanelEntry | undefined {
  if (frame === null) return undefined
  const contents = webContents.fromFrame(frame)
  // A destroyed contents has no main frame to read.
  if (contents === undefined || contents.isDestroyed()) return undefined
  return placedPanelOf(contents, contents.mainFrame === frame)
}
