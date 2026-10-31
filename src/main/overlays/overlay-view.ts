// One overlay's WebContentsView: built the way the toolbar popovers are
// (../permissions/popover-view.ts says why a separate view, not a region of
// the chrome), minus every decision about when it is shown, which is the
// host's. Nothing here knows an overlay's feature.
import { app, BaseWindow, WebContentsView } from 'electron'
import type { Rectangle, View, WebContents } from 'electron'
import { join } from 'node:path'
import { attachShown } from '../shell/attach-view.js'
import { rendererEntryUrl, validatedDevServerUrl } from '../shell/renderer-entry.js'
import { showContextMenu } from '../shell/context-menu.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { SHELL_PARTITION } from '../shell/shell-session.js'
import { INTERNAL_PAGE_BACKGROUND, MENU_POPOVER_BACKGROUND, PANEL_POPOVER_BACKGROUND, resolveThemeColor } from '../shell/theme-colors.js'
import { recordViewBackground } from '../shell/view-background-test-hook.js'
import { registerOverlayIpc } from './overlay-ipc.js'
import type { OverlayPort } from './overlay-ipc.js'
import type { OverlayDef, OverlayKey } from './overlay-types.js'

const CORNER_RADIUS = 10
/** A blur this soon after `reshow` is the hide it made, not the person leaving the view. */
const RESHOW_BLUR_GRACE_MS = 200

/** What a view is asked to give focus back to: a webContents, or nothing the host can reason about. */
export interface FocusTarget {
  readonly id: number
  focus: () => void
  isDestroyed: () => boolean
}

/** The narrow surface the host drives; a test replaces the whole module with a fake. */
export interface OverlayViewHandle {
  readonly id: number
  /** Adds the view as `parent`'s topmost child, or moves an existing child to the top, and shows it. */
  attach: (parent: View) => void
  /** Takes the view off the window for good: a view about to be destroyed. */
  detach: (parent: View) => void
  /** Takes the view off the screen but leaves it a child of its window, so the next `attach` only shows it again. */
  hide: () => void
  /** Hides and shows the view in one turn, keeping the keyboard where it was: what makes the chrome underneath it show again (README.md's Design notes). */
  reshow: () => void
  setBounds: (bounds: Rectangle) => void
  /** Where the view sits in its window now, as the window holds it. */
  getBounds: () => Rectangle
  /** The zoom factor of the view's page. */
  zoomFactor: () => number
  /** Focuses the page once it can take it, unless `wanted()` is false by then. */
  focusWhenReady: (wanted: () => boolean) => void
  send: (channel: string, message: unknown) => void
  refreshBackground: () => void
  isDestroyed: () => boolean
  isFocused: () => boolean
  focus: () => void
  destroy: () => void
}

export interface OverlayViewSpec {
  /** The caller's own `import.meta.dirname`, which the preload path is relative to. */
  readonly dirname: string
  readonly def: Pick<OverlayDef, 'name' | 'surface'>
  /** The corner radius, 0 for a view that sits flush against the window's edge. Absent is the card's own. */
  readonly radius?: number | undefined
  readonly port: OverlayPort
  readonly onBlur: () => void
  /** The view took the keyboard; runs inside the focus event itself. */
  readonly onTake: () => void
  readonly onFocus: () => void
  /** A key pressed down in the page, before the page sees it; true drops it. */
  readonly onKey?: (key: OverlayKey) => boolean
  /** The page's renderer process died (crashed, was killed or ran out of memory); the webContents itself is not destroyed. */
  readonly onGone: () => void
}

function backgroundFor (surface: OverlayDef['surface']): string {
  if (surface === 'clear') return '#00000000'
  if (surface === 'page') return resolveThemeColor(INTERNAL_PAGE_BACKGROUND)
  return resolveThemeColor(surface === 'menu' ? MENU_POPOVER_BACKGROUND : PANEL_POPOVER_BACKGROUND)
}

/** The page's address. The preload's gate and the ipc sender check both compare it character for character. */
export function overlayUrl (def: Pick<OverlayDef, 'name' | 'surface'>): string {
  const base = rendererEntryUrl(validatedDevServerUrl(app.isPackaged, process.env['ELECTRON_RENDERER_URL']), '/overlay/', 'overlay')
  return `${base}?overlay=${encodeURIComponent(def.name)}&surface=${def.surface}`
}

export function createOverlayView (spec: OverlayViewSpec): OverlayViewHandle {
  const url = overlayUrl(spec.def)
  const view = new WebContentsView({
    webPreferences: {
      preload: join(spec.dirname, '../preload/overlay.js'),
      partition: SHELL_PARTITION,
      additionalArguments: [`--orivon-overlay-url=${url}`],
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true
    }
  })
  const contents = view.webContents
  let reshownAt = 0
  // Before the view is ever attached, so the first frame composited is the
  // surface's colour and not the opaque white a new view defaults to.
  const color = backgroundFor(spec.def.surface)
  view.setBackgroundColor(color)
  recordViewBackground(contents.id, color)
  // The preload is privileged: a view holding it must never end up on a document other than `url`.
  lockNavigation(contents, url)
  view.setBorderRadius(spec.radius ?? CORNER_RADIUS)
  registerOverlayIpc(contents, url, spec.port)
  // Not from inside the native call that raised it: a window shrunk under an open popup blurs the popup while the resize is still running, and taking the view out of the window there kills the process.
  contents.on('blur', () => { setImmediate(() => { if (Date.now() - reshownAt > RESHOW_BLUR_GRACE_MS) spec.onBlur() }) })
  // Deferred too: a view attached before its first page commits takes focus as it commits, and focus given back
  // from inside that change does not hold.
  contents.on('focus', () => { spec.onTake(); setImmediate(spec.onFocus) })
  contents.on('render-process-gone', spec.onGone)
  // A text box in a popup (the find bar, a prompt, the bookmark bubble) gets the edit menu a tab's text box gets, and
  // nothing else: no page item, and nothing that opens a tab.
  contents.on('context-menu', (_event, params) => {
    if (!params.isEditable && params.selectionText === '') return
    const window = BaseWindow.getAllWindows().find((candidate) => candidate.contentView.children.includes(view))
    if (window !== undefined) showContextMenu(contents, params, { window, kiosk: true, openInNewTab: () => {} })
  })
  contents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || spec.onKey === undefined) return
    if (spec.onKey({ key: input.key, isAutoRepeat: input.isAutoRepeat })) event.preventDefault()
  })
  void contents.loadURL(url)

  return {
    id: contents.id,
    attach: (parent) => { attachShown(parent, view) },
    detach: (parent) => { parent.removeChildView(view) },
    // A warm view is hidden in place, never removed: see README.md's Design notes for why.
    hide: () => { view.setVisible(false) },
    reshow: () => {
      if (contents.isDestroyed()) return
      const focused = contents.isFocused()
      reshownAt = Date.now()
      view.setVisible(false)
      view.setVisible(true)
      if (focused) contents.focus()
    },
    setBounds: (bounds) => { view.setBounds(bounds) },
    getBounds: () => view.getBounds(),
    zoomFactor: () => (contents.isDestroyed() ? 1 : contents.getZoomFactor()),
    focusWhenReady: (wanted) => {
      // A view that never held focus can never blur, so a blur-closed overlay would stay open forever.
      const focus = (): void => { if (wanted() && !contents.isDestroyed()) contents.focus() }
      if (contents.isLoading()) contents.once('did-finish-load', focus)
      else focus()
    },
    send: (channel, message) => { if (!contents.isDestroyed()) contents.send(channel, message) },
    refreshBackground: () => {
      if (contents.isDestroyed()) return
      const next = backgroundFor(spec.def.surface)
      view.setBackgroundColor(next)
      recordViewBackground(contents.id, next)
    },
    isDestroyed: () => contents.isDestroyed(),
    isFocused: () => !contents.isDestroyed() && contents.isFocused(),
    focus: () => { if (!contents.isDestroyed()) contents.focus() },
    destroy: () => { if (!contents.isDestroyed()) contents.close() }
  }
}

/** A view the host can ask about focus: one it owns, or the chrome or the tab in front. */
export interface FocusCandidate extends FocusTarget {
  isFocused: () => boolean
}

/** Which of these holds keyboard focus, if any. Only the window's own views are asked: they are never offscreen,
 * and `isFocused()` on an offscreen one (an app's child host) kills the main process. */
export function focusedContents (candidates: ReadonlyArray<FocusCandidate | undefined>): FocusTarget | undefined {
  return candidates.find((candidate) => candidate !== undefined && !candidate.isDestroyed() && candidate.isFocused())
}
