// Which panels may be asked a USB device question. `navigator.hid.requestDevice()` reaches the session, not the page, so the
// session's listener finds the page by its frame here: only a panel the confirmation sheet has placed and shows is served, and
// only for its top frame. The hidden host, a frame inside a panel and a panel the sheet has hidden or closed get a cancel.
import { webContents } from 'electron'
import type { WebContents, WebFrameMain } from 'electron'
import type { DeviceStrip } from '../sessions/integration-hid.js'

export interface PanelStripEntry {
  /** The panel's view is in the window and shown now. */
  readonly placed: () => boolean
  /** Draws the question in the sheet the panel is placed in. */
  readonly strip: DeviceStrip
}

const panels = new Map<WebContents, PanelStripEntry>()

/** Serves `contents` until the returned function is called. */
export function servePanelStrip (contents: WebContents, entry: PanelStripEntry): () => void {
  panels.set(contents, entry)
  return () => { if (panels.get(contents) === entry) panels.delete(contents) }
}

/** The strip to ask for a request made from `frame`, or undefined when no placed panel's top frame made it. */
export function panelStripFor (frame: WebFrameMain | null): DeviceStrip | undefined {
  if (frame === null) return undefined
  const contents = webContents.fromFrame(frame)
  if (contents === undefined || contents.isDestroyed() || contents.mainFrame !== frame) return undefined
  const entry = panels.get(contents)
  return entry?.placed() === true ? entry.strip : undefined
}
