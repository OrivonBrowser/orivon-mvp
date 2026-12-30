// The one place an integration's own page is drawn inside the browser's window: an attached view in the session of the
// integration's sealed host, loading a page of the integration's pinned bundle. The node-runner sheet uses it, and so does
// the confirmation sheet's panel; each adds only where the panel goes, and the confirmation's adds a preload of its own. See README.md's Design notes.
import { createHostConsoleLimit } from './host-console.js'
import { WebContentsView } from 'electron'
import type { BaseWindow, Session, WebContents } from 'electron'
import { integrationSessionPrincipal } from '../sessions/integration-hid.js'
import type { DeviceStrip } from '../sessions/integration-hid.js'
import { attachShown } from '../shell/attach-view.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { validPanelRect } from './panel-rect.js'
import type { PanelRect } from './panel-rect.js'
import { assertHostConfined } from './host-session.js'
import type { TunnelOf } from './host-session.js'
import { servePanel } from './hid-panel-route.js'
import { markIntegrationHost } from './host-view.js'
import { loadWithin } from './load-within.js'

/** Why a panel ended: `closed` is its owner's `close()`, `parent-gone` the window closing, `gone` the page's renderer going away or the browser taking the panel back. */
export type PanelClosedReason = 'closed' | 'parent-gone' | 'gone'

export interface PanelViewSpec {
  /** The session of the integration's host. A panel in any other session is refused: it must be held to the discard port. */
  readonly session: Session
  readonly tunnelOf: TunnelOf
  /** The page to load, an address the session answers from the integration's own bundle. */
  readonly url: string
  readonly parent: BaseWindow
  /** A preload for a panel that is given a narrow surface of its own, with the launch arguments it reads and a hook that runs on the panel's web contents before its page loads (where its ipc is registered). None by default: the node runner's panel has no preload. */
  readonly preload?: { readonly path: string, readonly arguments: readonly string[], readonly beforeLoad: (contents: WebContents) => void }
  /** True for a panel whose integration is granted `web.embed`: its page may hold `<webview>` elements, each still judged by that grant when it attaches (`../embed/embed-host.ts`). */
  readonly showsSites?: boolean
  /** True when the panel's owner stacks it itself, right over the view it belongs to, so the window's restack does not lift it above later views. */
  readonly stackedByOwner?: boolean
  /** Draws a question about a USB device in the window the panel is placed in. When given, `navigator.hid.requestDevice()` in this panel is asked through it while the panel is placed and shown, and cancelled otherwise. */
  readonly deviceStrip?: DeviceStrip
  /**
   * Tells the window the panel is placed in that its camera is on (true), when the browser has answered the panel's camera request, and
   * that it is off (false), when the panel ends. When given, the panel may be answered a camera request while it is placed and shown. A
   * panel that is hidden while its camera is on ends, as an owner that cannot show the camera is on must not leave it running.
   */
  readonly camera?: (on: boolean) => void
  /** Where the panel goes in the window's content now, read at each `reposition`; anything that is not a rectangle inside the window hides the panel. */
  readonly placement: () => PanelRect | null
  /** Called once, when the panel ends for any reason after it opened. */
  readonly onClosed: (reason: PanelClosedReason) => void
}

export interface PanelView {
  readonly webContents: WebContents
  /** The view itself, for an owner that places it by its own means (it passes a `placement` that is always null and attaches this): the side panel's guest slot does. */
  readonly view: WebContentsView
  /** Reads the placement and moves the panel there; false, with the panel hidden, when the placement is not valid. */
  reposition: () => boolean
  /** Lifts the panel above everything else in the window, which the overlay host asks after it puts its own views back. */
  restack: () => void
  /** Ends the panel; does nothing after it has ended. */
  close: () => void
  isOpen: () => boolean
}

const open = new WeakMap<BaseWindow, Set<PanelView>>()

/** What runs in a window after a panel joins it. */
const afterMount = new WeakMap<BaseWindow, () => void>()

/** Every open panel and the principal of the host session it runs in, whether or not its owner stacks it itself. */
const running = new Set<{ readonly principal: string | undefined, readonly close: () => void }>()

/** Ends every open panel that runs in the session of `principal`'s host: what holds a device open when the integration loses its device grant. */
export function closePanelsOf (principal: string): void {
  for (const each of [...running]) if (each.principal === principal) each.close()
}

/** Lifts every open panel of `parent`, in the order they opened. */
export function restackPanelViews (parent: BaseWindow): void {
  for (const panel of [...open.get(parent) ?? []]) panel.restack()
}

/** The panels of `parent` as the one panel its overlay host adopts: never closed by it, and open while any is. `mounted` runs after a panel joins the window: what must stay above it is lifted again there. */
export function panelViewsOf (parent: BaseWindow, mounted: () => void): { close: () => void, isOpen: () => boolean, restack: () => void } {
  afterMount.set(parent, mounted)
  return { close: () => {}, isOpen: () => (open.get(parent)?.size ?? 0) > 0, restack: () => { restackPanelViews(parent) } }
}

function contentSizeOf (parent: BaseWindow): { width: number, height: number } {
  const [width = 0, height = 0] = parent.getContentSize()
  return { width, height }
}

/**
 * Opens the panel: a view with nothing the host's own view has either (no preload unless the caller names one, no way to navigate away,
 * no popup, no dialog), loaded once the session is confirmed confined, and recorded as an integration's so no count of a site's pages
 * includes it. Throws, leaving nothing open, when the session is not confined or the page does not load at `url`.
 */
export async function createPanelView (spec: PanelViewSpec): Promise<PanelView> {
  const { session, parent, url } = spec
  const view = new WebContentsView({
    webPreferences: {
      session, sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false, disableDialogs: true, webviewTag: spec.showsSites === true,
      ...(spec.preload === undefined ? {} : { preload: spec.preload.path, additionalArguments: [...spec.preload.arguments] })
    }
  })
  const { webContents } = view
  markIntegrationHost(webContents)
  const discard = (): void => { if (!webContents.isDestroyed()) webContents.close() }
  try {
    webContents.setAudioMuted(true)
    webContents.setWebRTCIPHandlingPolicy('disable_non_proxied_udp')
    // A panel's page can try again and again, and its address may be a private session's: a few lines, naming none.
    const note = createHostConsoleLimit((text) => { console.warn(`[orivon][integration-host panel] ${text}`) })
    lockNavigation(webContents, undefined, () => { note('refused a navigation') })
    spec.preload?.beforeLoad(webContents)
    await assertHostConfined(session, spec.tunnelOf)
    await loadWithin(async () => { await webContents.loadURL(url) })
    if (webContents.getURL() !== new URL(url).href) throw new Error('the panel did not settle at the address it was asked for')
    if (parent.isDestroyed()) throw new Error('the window the panel was for is gone')
  } catch (error) {
    discard()
    throw error
  }

  let ended = false
  let inWindow = false
  let visible = false
  let cameraLive = false

  const panel: PanelView = {
    webContents,
    view,
    reposition: () => {
      if (ended || parent.isDestroyed()) return false
      let wanted: unknown = null
      try { wanted = spec.placement() } catch (error) { console.error('[orivon][integration-host panel] the placement failed:', error) }
      const rect = validPanelRect(wanted, contentSizeOf(parent))
      if (rect === null) {
        if (cameraLive) { finish('gone'); return false }
        if (inWindow && visible) view.setVisible(false)
        visible = false
        return false
      }
      view.setBounds(rect)
      const joins = !inWindow
      if (joins) attachShown(parent.contentView, view)
      else if (!visible) view.setVisible(true)
      inWindow = true
      visible = true
      if (joins && spec.stackedByOwner !== true) afterMount.get(parent)?.()
      return true
    },
    restack: () => {
      if (ended || !inWindow || !visible || parent.isDestroyed()) return
      attachShown(parent.contentView, view)
    },
    close: () => { finish('closed') },
    isOpen: () => !ended
  }

  const registered = { principal: integrationSessionPrincipal(session), close: () => { finish('gone') } }
  running.add(registered)
  /** The browser answered the panel's camera request. */
  const cameraOn = (): void => {
    if (ended || cameraLive || spec.camera === undefined) return
    cameraLive = true
    tellCamera(true)
  }
  function tellCamera (on: boolean): void {
    try {
      spec.camera?.(on)
    } catch (error) {
      console.error('[orivon][integration-host panel] the panel\'s owner failed when its camera changed:', error)
    }
  }
  const unserve = spec.deviceStrip === undefined && spec.camera === undefined
    ? undefined
    : servePanel(webContents, { placed: () => !ended && inWindow && visible, ...(spec.deviceStrip === undefined ? {} : { strip: spec.deviceStrip }), ...(spec.camera === undefined ? {} : { cameraOn }) })

  function finish (reason: PanelClosedReason): void {
    if (ended) return
    ended = true
    unserve?.()
    if (cameraLive) {
      cameraLive = false
      tellCamera(false)
    }
    running.delete(registered)
    open.get(parent)?.delete(panel)
    if (!parent.isDestroyed()) {
      parent.removeListener('closed', onParentClosed)
      if (inWindow && parent.contentView.children.includes(view)) parent.contentView.removeChildView(view)
    }
    discard()
    try {
      spec.onClosed(reason)
    } catch (error) {
      console.error('[orivon][integration-host panel] the panel\'s owner failed when it ended:', error)
    }
  }
  function onParentClosed (): void { finish('parent-gone') }

  parent.once('closed', onParentClosed)
  webContents.once('destroyed', () => { finish('gone') })
  // A crashed renderer leaves the view standing and fires no 'destroyed': end the panel here so its owner hears and the dead rectangle goes.
  webContents.on('render-process-gone', (_event, details) => {
    console.error(`[orivon][integration-host panel] the renderer died: ${details.reason} (exit ${String(details.exitCode)})`)
    finish('gone')
  })
  if (spec.stackedByOwner !== true) {
    const held = open.get(parent) ?? new Set<PanelView>()
    held.add(panel)
    open.set(parent, held)
  }
  panel.reposition()
  return panel
}
