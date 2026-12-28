// The `WebContentsView` lifecycle the toolbar popups share: sizing, click-away dismissal and content-height resizing.
// The site-info popup (./site-info-panel.ts) and the Available networks popup (../networks/networks-panel.ts) are built
// on it. Neither caller's own domain (site facts, node cards) belongs here; this file only ever moves a rectangle of
// somebody else's web content around.
//
// WHY A SEPARATE VIEW, NOT A REGION OF THE CHROME VIEW: the chrome view is
// exactly CHROME_HEIGHT tall (window.ts) and growing it to hold a popup
// would need window-level transparency to avoid painting an opaque band
// over the page -- and Electron only honours a transparent View inside a
// `transparent: true` window, which the shell's is not, by design. A
// separate view sized to the popup needs none of that.

import { app, WebContentsView, type BaseWindow, type View, type WebContents } from 'electron'
import { join } from 'node:path'
import { attachShown } from '../shell/attach-view.js'
import { rendererEntryUrl, validatedDevServerUrl } from '../shell/renderer-entry.js'
import { lockNavigation } from '../shell/lock-navigation.js'
import { isEchoOfClose } from '../shell/press-stamps.js'
import { SHELL_PARTITION } from '../shell/shell-session.js'
import type { ShellEntry } from '../shell/shell-session.js'
import { watchArrival } from './popover-arrival.js'
import type { ArrivalHold } from './popover-arrival.js'
import { resolveThemeColor } from '../shell/theme-colors.js'
import type { ThemeColorPair } from '../shell/theme-colors.js'
import { recordPopoverShown, recordViewBackground } from '../shell/view-background-test-hook.js'

const WIDTH = 380
/** Until the page reports its real content height, and a floor under it --
 * a popup that opens as a 24px sliver while the list loads reads as broken. */
const INITIAL_HEIGHT = 180
const MIN_HEIGHT = 120
/** Gap under the toolbar icon, and the smallest margin kept to the window
 * edges so the popup never sits flush against them. */
const GAP = 6
const EDGE = 8
const CORNER_RADIUS = 10
/** How long a page that has not told its height yet keeps its popup off the screen: past it the popup shows as it is. */
const UNDRAWN_MS = 3_000
/** How long a popup built ahead of a click that never came is kept, its window's closing included. */
const AHEAD_MS = 5_000

/** Where a popup's toolbar icon is, in the chrome view's own client
 * coordinates. The chrome view is pinned at 0,0 with the window's full
 * width (window.ts's layoutChrome), so these are also window-content
 * coordinates -- no translation, and nothing here needs to know how tall
 * the chrome currently is. */
export interface PopoverAnchor {
  readonly x: number
  readonly y: number
  readonly width: number
  readonly height: number
}

export type PopoverAlign = 'left' | 'right'

export interface PopoverSpec {
  /** The calling module's own `import.meta.dirname`, which `preloadRelPath` is relative to. */
  readonly dirname: string
  /** electron-vite dev-server subpath, e.g. `/settings/`. */
  readonly entryPath: string
  /** The renderer entry this popup loads when built. */
  readonly entry: ShellEntry
  /** Preload script path relative to `dirname`, e.g. `../preload/networks.js`. */
  readonly preloadRelPath: string
  /** The `--orivon-<name>-url` flag this popup's own preload gates on -- see e.g. `../../preload/networks.ts`. */
  readonly urlArgName: string
  /** `'right'` hangs the popup off its icon's right edge (the Available networks popup, near the window's right edge); `'left'` off its left edge (the site-info popup, near the window's left edge). */
  readonly align: PopoverAlign
  /**
   * Registers whatever `NETWORKS_COMMAND_CHANNEL`-shaped IPC this popup
   * owns for its `webContents`, wired to resize via `onContentHeight`.
   * `url` is the exact address this popup was loaded at (`lockNavigation`
   * already refuses any other), so the registered handler can check it the
   * same way `../shell/chrome-ipc.ts`'s own `isFromChrome` checks the chrome view's
   * URL alongside its identity. Returns the teardown `close()` runs when the
   * popup is actually destroyed -- typically `ipcMain.removeHandler`. Called
   * once per `WebContentsView`, with the `about` of the open it is built for,
   * matching the channel's own lifecycle (`ipcMain.handle`
   * throws if registered twice).
   */
  readonly registerIpc: (webContents: WebContents, url: string, onContentHeight: (height: number) => void, about: unknown) => () => void
  /** The largest this popup may grow to before its own content scrolls, independent of `room` below (which still
   * applies on top of this). Defaults to no cap: only the room below the anchor makes the popup scroll. */
  readonly maxHeight?: number
  /** This popup's own `--wbg` token, literally, both themes -- what the view
   * is painted BEFORE its own page has loaded that CSS, so nothing white
   * shows in the gap (a freshly created `WebContentsView` defaults to an
   * opaque white). Resolved against the live `nativeTheme` at construction. */
  readonly background: ThemeColorPair
  /** The tab in front. A popup that closes while it holds the keyboard hands it back here, so the next key press (Ctrl+F) reaches a view that handles it. Never read from `getFocusedWebContents()`, which can touch a torn-down view. */
  readonly activeContents?: () => WebContents | undefined
}

/** What one open of a popup is of. Two opens with the same words are of the same thing, so a popup built ahead for one serves the other. */
export interface PopoverOpen {
  /** Appended after the url argument verbatim, e.g. `--orivon-site-info-page=web3`. */
  readonly extraArgs?: readonly string[]
  /** The toolbar icon asking: while the popup shows, another key swaps to that icon's content; just after a blur close, only the key that was showing is read as an echo. */
  readonly key?: string
  /** Handed to `registerIpc`: what the page may ask about. Plain data. */
  readonly about?: unknown
}

export interface PopoverView {
  /** `pressedAt` is the time, on main's clock, of the press this click completes (see ../shell/press-stamps.ts); a click without one is judged by the clock alone. */
  toggle: (anchor: PopoverAnchor, open?: PopoverOpen, pressedAt?: number) => void
  /** Builds the popup of `open` off the screen, ahead of the click that usually follows a hover, so the click finds its page drawn.
   * Kept for `AHEAD_MS`, one at a time. A no-op while a popup shows. */
  prewarm: (open?: PopoverOpen) => void
  close: () => void
  isOpen: () => boolean
  /** The open popup was opened while `contents`, a tab's page, had not committed its first page. When that page commits and takes the keyboard, the popup takes it back and stays, once; a press in the page, or the page having loaded, ends this and the popup closes as a click away does. A no-op while the popup is closed. */
  holdAgainstArrival: (contents: WebContents) => void
  /** Moves an open popup back above every other child of the window, where a later `addChildView` of a sibling left it under. */
  restack: () => void
}

/** Exported for its own unit tests (popover-view.test.ts): pure geometry, no view or IPC involved. */
export function popoverBounds (win: BaseWindow, anchor: PopoverAnchor, align: PopoverAlign, contentHeight: number, maxHeight: number): Electron.Rectangle {
  const { width: winWidth, height: winHeight } = win.getContentBounds()

  const preferredX = align === 'right' ? anchor.x + anchor.width - WIDTH : anchor.x
  const x = Math.round(Math.min(Math.max(preferredX, EDGE), Math.max(EDGE, winWidth - WIDTH - EDGE)))
  const y = Math.round(anchor.y + anchor.height + GAP)

  // Sized to its content, then bounded twice: by the popup's own maxHeight
  // (a fixed cap for one whose list can run long, or unbounded for one that
  // should simply show everything), and by the room actually left below the
  // toolbar so it is never cut off by the window edge. Past either, the
  // list scrolls inside the popup.
  const room = winHeight - y - EDGE
  const height = Math.round(Math.max(MIN_HEIGHT, Math.min(contentHeight, maxHeight, room)))
  return { x, y, width: Math.min(WIDTH, winWidth - EDGE * 2), height }
}

/** One popup's view, for one open. */
interface Popup {
  readonly view: WebContentsView
  /** Its contents and their id. A view whose contents were destroyed answers `webContents` with nothing, so the close path reads these instead. */
  readonly contents: WebContents
  readonly contentsId: number
  readonly open: PopoverOpen
  removeIpc: () => void
  /** The height its page told last; undefined until it has drawn. */
  height: number | undefined
  /** It was put in the window. */
  joined: boolean
  /** This module closed it, whose `destroyed` event follows. */
  closedHere: boolean
  /** Gives up a popup built ahead, or shows one whose page tells no height. */
  timer: ReturnType<typeof setTimeout> | null
}

const sameOpen = (a: PopoverOpen, b: PopoverOpen): boolean => JSON.stringify([a.key, a.extraArgs, a.about]) === JSON.stringify([b.key, b.extraArgs, b.about])

export function createPopoverView (win: BaseWindow, contentView: View, spec: PopoverSpec): PopoverView {
  const maxHeight = spec.maxHeight ?? Number.POSITIVE_INFINITY

  /** The popup the person asked for: in the window once its page has drawn. */
  let shown: Popup | null = null
  /** The popup built ahead of a click. */
  let ahead: Popup | null = null
  /** The showing popup's own toolbar-icon position. */
  let currentAnchor: PopoverAnchor | null = null
  let lastClosedAt = 0
  /** Which icon the last popup that closed was opened by. */
  let lastClosedKey = ''
  /** Set while the showing popup waits for a tab's first page to commit (`holdAgainstArrival`). */
  let arrival: ArrivalHold | null = null

  /** A view's contents, or undefined once they were destroyed (the view then answers `webContents` with nothing, whatever its type says). */
  function contentsOf (view: WebContentsView): WebContents | undefined {
    const contents = view.webContents as WebContents | undefined
    return contents === undefined || contents.isDestroyed() ? undefined : contents
  }

  function currentBackground (): string {
    return resolveThemeColor(spec.background)
  }

  /** Builds one `WebContentsView`, loads it, and wires everything that does not depend on whether it is on screen yet:
   * background, navigation lockdown, the command channel, and the blur-closes-it behaviour. */
  function construct (open: PopoverOpen): Popup {
    const url = rendererEntryUrl(validatedDevServerUrl(app.isPackaged, process.env['ELECTRON_RENDERER_URL']), spec.entryPath, spec.entry)

    const view = new WebContentsView({
      webPreferences: {
        preload: join(spec.dirname, spec.preloadRelPath),
        partition: SHELL_PARTITION,
        additionalArguments: [`--${spec.urlArgName}=${url}`, ...open.extraArgs ?? []],
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        webSecurity: true
      }
    })
    // Set BEFORE this view is ever attached, so the first frame Electron
    // composites for it is already this popup's own theme colour, not the
    // default opaque white a fresh WebContentsView otherwise shows for
    // however long the page takes to load its own `background: var(--wbg)`.
    const color = currentBackground()
    view.setBackgroundColor(color)
    recordViewBackground(view.webContents.id, color)
    // The popup's preload (`spec.preloadRelPath`) is privileged in exactly
    // the chrome view's own way, gated on the identical `location.href ===
    // expectedUrl` pattern -- a view holding it must never end up attached
    // to a document other than `url`. Locked before the load, as every
    // caller does (lock-navigation.ts says why that is safe).
    lockNavigation(view.webContents, url)
    view.setBorderRadius(CORNER_RADIUS)
    // The width the page lays out at before it is on screen: the height it tells is then the one it will have.
    view.setBounds({ x: 0, y: 0, width: WIDTH, height: INITIAL_HEIGHT })
    const popup: Popup = { view, contents: view.webContents, contentsId: view.webContents.id, open, removeIpc: () => {}, height: undefined, joined: false, closedHere: false, timer: null }

    popup.removeIpc = spec.registerIpc(view.webContents, url, (contentHeight) => {
      popup.height = contentHeight
      if (shown === popup) place(popup)
    }, open.about)
    // Click-away dismissal, the one behaviour that makes this feel like a
    // toolbar popup rather than a stuck overlay. After the native call, never
    // inside it: Chromium blurs a view a window resize leaves outside from
    // within `setSize`, and removing the view there ends the main process.
    view.webContents.on('focus', () => { arrival?.popupHoldsKeyboard() })
    view.webContents.on('blur', () => {
      setImmediate(() => {
        if (shown !== popup) return
        // The page taking the keyboard as its first page commits is not a click away: the popup takes it back, once.
        if (arrival?.arrivedWithKeyboard() === true) {
          arrival.end()
          contentsOf(view)?.focus()
          return
        }
        hide()
      })
    })
    // A popup whose page is gone (crashed, or its contents destroyed) leaves the window the same way a click away does,
    // so the person's next click on its icon opens a new one instead of closing the dead one.
    const gone = (): void => {
      if (ahead === popup) { dropAhead(); return }
      const wasShown = shown === popup
      // The popup held the keyboard, and its page is gone before it can hand it back.
      if (wasShown) hide(true)
      // Not the echo of a click away: the next click on the icon is a request to open. A popup this module closed itself is that echo.
      if (wasShown || !popup.closedHere) lastClosedAt = 0
    }
    view.webContents.on('render-process-gone', gone)
    view.webContents.once('destroyed', gone)
    void view.webContents.loadURL(url)
    return popup
  }

  function stopTimer (popup: Popup): void {
    if (popup.timer !== null) clearTimeout(popup.timer)
    popup.timer = null
  }

  /** Ends a popup's page and its command channel. */
  function destroy (popup: Popup): void {
    stopTimer(popup)
    popup.closedHere = true
    popup.removeIpc()
    contentsOf(popup.view)?.close()
  }

  function dropAhead (): void {
    const popup = ahead
    ahead = null
    if (popup !== null) destroy(popup)
  }

  /** Sizes the showing popup to its content, and puts it in the window the first time. */
  function place (popup: Popup): void {
    if (currentAnchor === null || contentsOf(popup.view) === undefined) return
    popup.view.setBounds(popoverBounds(win, currentAnchor, spec.align, popup.height ?? INITIAL_HEIGHT, maxHeight))
    if (popup.joined) return
    popup.joined = true
    stopTimer(popup)
    // Added last, so it renders above the active tab's view. Tab switches
    // and clicks into the page both blur this webContents, which hides the
    // popup below -- so it can never be left stranded under a view that was
    // attached after it.
    attachShown(contentView, popup.view)
    recordPopoverShown(popup.contentsId, true)
    // Focus is taken explicitly: a view that never held focus can never
    // blur, and the popup would then stay open forever. A page still loading
    // is focused once it is ready to take it.
    if (popup.contents.isLoading()) {
      popup.contents.once('did-finish-load', () => { if (shown === popup) contentsOf(popup.view)?.focus() })
    } else {
      popup.contents.focus()
    }
  }

  function show (anchor: PopoverAnchor, open: PopoverOpen): void {
    const built = ahead !== null && sameOpen(ahead.open, open) ? ahead : null
    if (built === null) dropAhead()
    ahead = null
    const popup = built ?? construct(open)
    stopTimer(popup)
    currentAnchor = anchor
    shown = popup
    // On screen once its page has drawn, never as an empty card.
    if (popup.height !== undefined) place(popup)
    else popup.timer = setTimeout(() => { if (shown === popup) place(popup) }, UNDRAWN_MS)
  }

  /** `focusTabAfter`: the popup's page is gone, so it cannot be asked whether it held the keyboard. */
  function hide (focusTabAfter = false): void {
    if (shown === null) return
    arrival?.end()
    const popup = shown
    shown = null
    currentAnchor = null
    lastClosedAt = Date.now()
    lastClosedKey = popup.open.key ?? ''
    // Read before the view leaves: a blur close finds it already false, and focus then stays where the person put it.
    const hadFocus = focusTabAfter || (!popup.contents.isDestroyed() && popup.contents.isFocused())
    // A throw here (a window being disposed) must not skip the cleanup below nor reach the caller.
    try {
      if (popup.joined) contentView.removeChildView(popup.view)
    } catch (error) {
      console.error('[popover] detaching the popup failed', error)
    }
    recordPopoverShown(popup.contentsId, false)
    destroy(popup)
    if (hadFocus) {
      const tab = spec.activeContents?.()
      if (tab !== undefined && !tab.isDestroyed()) tab.focus()
    }
  }

  return {
    toggle (anchor, open = {}, pressedAt) {
      const key = open.key ?? ''
      if (shown !== null) {
        const sameIcon = (shown.open.key ?? '') === key
        hide()
        if (!sameIcon) show(anchor, open)
        return
      }
      // See isEchoOfClose's own doc: a toggle arriving just after our
      // own blur-triggered hide is that hide's echo, not fresh intent -- when
      // it is the same icon. Another icon's click is fresh intent.
      if (key === lastClosedKey && isEchoOfClose(lastClosedAt, pressedAt, Date.now())) return
      show(anchor, open)
    },
    prewarm (open = {}) {
      if (shown !== null) return
      if (ahead === null || !sameOpen(ahead.open, open)) {
        dropAhead()
        ahead = construct(open)
      }
      stopTimer(ahead)
      ahead.timer = setTimeout(dropAhead, AHEAD_MS)
    },
    close: () => { hide() },
    isOpen: () => shown !== null,
    holdAgainstArrival (contents) {
      if (shown === null) return
      arrival?.end()
      const hold: ArrivalHold = watchArrival(contents, () => { if (arrival === hold) arrival = null })
      arrival = hold
    },
    restack () { if (shown?.joined === true && contentsOf(shown.view) !== undefined) attachShown(contentView, shown.view) }
  }
}
