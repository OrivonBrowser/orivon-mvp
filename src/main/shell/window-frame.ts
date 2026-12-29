// The native window around the shell: a frameless BaseWindow whose title-bar
// overlay follows the OS theme, and the rule for when it first appears. What
// goes inside it is window.ts's business.
//
// Frameless, kept cheap: titleBarStyle: 'hidden' + titleBarOverlay lets
// Electron draw native minimise/maximise/close on Windows/Linux;
// trafficLightPosition keeps macOS's native traffic lights, just repositioned.
// BaseWindow accepts all three options and win.setTitleBarOverlay exists
// (checked against electron.d.ts, not assumed).
import { app, BaseWindow, nativeTheme, screen } from 'electron'
import { join } from 'node:path'
import type { Placement } from './window-options.js'
import { onThemeUpdated } from './theme-colors.js'
import { markStartup } from '../startup/startup-marks-runner.js'

// Kept in sync with src/renderer/style.css's --wchrome/--wink tokens --
// same dual-source-of-truth pattern as window.ts's CHROME_HEIGHT. The overlay
// is native-drawn chrome outside the renderer's DOM, so CSS alone can't
// theme it; `onThemeUpdated` below re-applies these on a live OS theme
// change.
const OVERLAY_DARK = { color: '#1e1f24', symbolColor: '#e6e7e8' }
const OVERLAY_LIGHT = { color: '#e4e4eb', symbolColor: '#202124' }
// A private window is tinted (src/renderer/style.css's `data-private`), so it is never taken for the person's own.
const OVERLAY_PRIVATE_DARK = { color: '#251c36', symbolColor: '#e6e7e8' }
const OVERLAY_PRIVATE_LIGHT = { color: '#d8cfe8', symbolColor: '#202124' }

// The window's own background at creation, same values as the overlay's `color` above
// (== src/renderer/style.css's --wchrome for each theme/private combination)
// -- Electron paints this the instant the window is created, before either
// view has a pixel to show, so it is what a window opened in front after the launch's
// first (shown at once, see `showWhenReady` below) shows instead of a flash of white.
// Once a tab is shown the colour is that tab's (window-backing.ts).
const BACKGROUND_DARK = OVERLAY_DARK.color
const BACKGROUND_LIGHT = OVERLAY_LIGHT.color
const BACKGROUND_PRIVATE_DARK = OVERLAY_PRIVATE_DARK.color
const BACKGROUND_PRIVATE_LIGHT = OVERLAY_PRIVATE_LIGHT.color

/** Height of the native overlay: the tab row's height, in src/renderer/style.css too. */
const OVERLAY_HEIGHT = 36

/** The smallest a window can be made, a size the toolbar still leaves the address field room at:
 * styles/toolbar.css's narrow rule (its `max-width: 640px` query) is written against this width. */
export const MIN_WINDOW_WIDTH = 500
export const MIN_WINDOW_HEIGHT = 400

// Dev/test tooling only -- never gated on app.isPackaged or "is this a
// production build" (run-from-source is a real shipping path on Windows and
// macOS, CLAUDE.md Rule 8; a real user's window must always take focus).
// showInactive() shows the window without activating it, so a build or e2e
// run started while the owner is typing elsewhere does not steal keystrokes.
// Set by `npm run dev`, and by test/support/launch-electron.mjs for every Electron
// launch it makes -- docs/development/setup.md.
const NO_FOCUS = process.env['ORIVON_WINDOW_NO_FOCUS'] === '1'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

/** Whether a window may be made taller than the screen it is on. macOS keeps a window's height inside the screen's
 * visible frame, so a window asked to be 800 high on a display 768 high is cut to about 737 there, where Windows and
 * Linux hold the 800. Electron takes the choice only at construction (`enableLargerThanScreen`, macOS only; the other
 * systems ignore it), so a test build reads ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN=1 here, and an ordinary build,
 * which holds none of this, always keeps the window on the screen. */
export function windowMayExceedScreen (env: NodeJS.ProcessEnv = process.env): boolean {
  return SEAM_ENABLED && env['ORIVON_TEST_WINDOW_LARGER_THAN_SCREEN'] === '1'
}

export interface WindowFrame {
  readonly win: BaseWindow
  /** Where the window was asked to open, re-asserted by `showWhenReady`. */
  readonly initialBounds: { x: number, y: number, width: number, height: number }
  /** A kiosk window holds the whole screen: nothing re-asserts a size on it. */
  readonly kiosk: boolean
}

/** The colour a window is created with, and the chrome view's, for the current
 * OS/app theme (window-backing.ts takes over the window's background once a tab
 * is shown) -- exported so window.ts can paint the chrome view (its own WebContentsView, a separate
 * surface from the BaseWindow's own background) the SAME colour before it has
 * a pixel of its own to show, one home for the fact rather than a second copy
 * of these constants there. */
export function windowBackgroundColor (isPrivate: boolean): string {
  return isPrivate
    ? (nativeTheme.shouldUseDarkColors ? BACKGROUND_PRIVATE_DARK : BACKGROUND_PRIVATE_LIGHT)
    : (nativeTheme.shouldUseDarkColors ? BACKGROUND_DARK : BACKGROUND_LIGHT)
}

/** The size a window opens with when nothing says otherwise, on a display whose bounds are `bounds`. */
export function defaultWindowSize (bounds: { width: number, height: number }): { width: number, height: number } {
  return { width: Math.min(1280, bounds.width), height: Math.min(800, bounds.height) }
}

/** `dirname`: the calling module's own `import.meta.dirname`, from which a run
 * from source finds the repo's build/icon-source.png (out/main -> ../../build). */
export function createWindowFrame (dirname: string, place: Placement = {}, isPrivate = false, kiosk = false, smallest = { width: MIN_WINDOW_WIDTH, height: MIN_WINDOW_HEIGHT }): WindowFrame {
  const overlay = (): { color: string, symbolColor: string } => isPrivate
    ? (nativeTheme.shouldUseDarkColors ? OVERLAY_PRIVATE_DARK : OVERLAY_PRIVATE_LIGHT)
    : (nativeTheme.shouldUseDarkColors ? OVERLAY_DARK : OVERLAY_LIGHT)
  const background = (): string => windowBackgroundColor(isPrivate)
  // Hands the app icon to the window. GNOME's dock does not read it -- the
  // icon shown for a running window comes from matching the window's WM_CLASS
  // ("orivon", or "orivon-source" from source) against a .desktop entry's Icon=/StartupWMClass, and this
  // option's X11 _NET_WM_ICON property stays empty on this Electron build even
  // when set. Window managers that do read the property use it, so the line
  // stays; packaged builds get their .desktop from electron-builder.yml.
  // A packaged build loads resources/icon.png (extraResources there); a run from
  // source has an icon of its own, as its desktop entry does.
  const iconPath = app.isPackaged
    ? join(process.resourcesPath, 'icon.png')
    : join(dirname, '../../build/icon-source.png')

  // Centers on the OS's primary display. Not on whichever display holds the
  // pointer: Wayland does not let an app control its own window position at
  // all, so that buys nothing.
  // Sized against bounds, not workArea. A display's workArea is the panel
  // minus the desktop environment's reserved struts, and on a multi-monitor
  // layout where the monitors have different heights and vertical offsets,
  // Chromium on X11 clips the primary's work area to the desktop's single
  // _NET_WORKAREA rectangle, which can be far shorter than the monitor -- a
  // 1920x1080 primary can come back 328px tall. Clamping the window to that
  // produces a letterbox slot with no way to grow it from here; bounds is
  // the physical panel and is always right.
  const { bounds } = screen.getPrimaryDisplay()
  const { width, height } = defaultWindowSize(bounds)
  const initialBounds = {
    x: bounds.x + Math.round((bounds.width - width) / 2),
    y: bounds.y + Math.round((bounds.height - height) / 2),
    width,
    height,
    ...place
  }

  const initialOverlay = overlay()
  const win = new BaseWindow({
    ...initialBounds,
    // What a task switcher and a window list call it; left unset, it is the app name ("orivon").
    title: app.isPackaged ? 'Orivon Browser' : 'Orivon (source)',
    show: false,
    minWidth: smallest.width,
    minHeight: smallest.height,
    kiosk,
    ...(windowMayExceedScreen() ? { enableLargerThanScreen: true } : {}),
    icon: iconPath,
    backgroundColor: background(),
    titleBarStyle: 'hidden',
    titleBarOverlay: { ...initialOverlay, height: OVERLAY_HEIGHT },
    // The 14px buttons centred on the tabs' middle, 21px down the 36px tab row,
    // as the + after the tabs is -- macOS ignores titleBarOverlay entirely and
    // uses this instead. The chrome draws the same three in full screen
    // (src/renderer/chrome/mac-window-buttons.ts), where the system hides them.
    trafficLightPosition: { x: 20, y: 14 }
  })

  // titleBarOverlay is Windows/Linux only and has no live theme callback
  // of its own -- re-push both colours whenever the OS scheme flips, or
  // the native buttons freeze at whatever theme was active on launch.
  // macOS ignores the call entirely (trafficLightPosition covers it), so
  // skip it there rather than call a method on a platform it doesn't
  // apply to. Registered through theme-colors.ts's `onThemeUpdated`, not a
  // `nativeTheme.on('updated', ...)` of its own -- `nativeTheme` is one
  // process-wide EventEmitter, and one direct listener per window would
  // print `MaxListenersExceededWarning [NativeTheme]` from the 4th window
  // on. Unregistered on 'closed', or a later theme change would call
  // setTitleBarOverlay on an already-destroyed window.
  function applyOverlayForTheme (): void {
    if (process.platform === 'darwin') return
    win.setTitleBarOverlay(overlay())
  }
  const unregisterOverlayThemeListener = onThemeUpdated(applyOverlayForTheme)
  win.on('closed', () => { unregisterOverlayThemeListener() })

  return { win, initialBounds, kiosk }
}

export interface ShowOptions {
  /** This is the launch's own first window (window-options.ts's own doc on `ShellWindowOptions.firstOfLaunch`)
   * -- it waits for `ready-to-show`, and it is the only one `ORIVON_WINDOW_NO_FOCUS=1` may show inactive. */
  firstOfLaunch?: boolean | undefined
  /** Maximised once shown, from the size `initialBounds` names: un-maximising returns to it. */
  maximized?: boolean | undefined
  /** Shown without taking focus, whatever the launch switch says, once it can paint: it comes up behind the
   * window in use, so nothing is gained by showing it empty. */
  inactive?: boolean | undefined
  /** Called once the window has been shown. */
  onShown?: (() => void) | undefined
  /** Called once, when the page has rendered (`ready-to-show`), and not when the fallback timer shows the window: that one may show nothing drawn. Only a window that waits for its first paint has one. */
  onPainted?: (() => void) | undefined
  /** Starts what makes the page paint while the window is hidden and returns the way to end it. Only a window that waits for its first paint calls it, and it ends once the window is shown. */
  holdPaint?: (() => () => void) | undefined
}

/** Shows the window, once only. The launch's first window, and a window that comes up behind (`inactive`), wait for
 * their first paint, so no empty frame shows while the process is still starting; a hidden window paints nothing by
 * itself, so `holdPaint` makes its page paint meanwhile (hidden-paint.ts, and DESIGN.md for why). A window opened in
 * front later is shown at once: the process is warm, and the creation colour (`windowBackgroundColor`) holds the
 * frame until the views paint. */
export function showWhenReady ({ win, initialBounds, kiosk }: WindowFrame, options: ShowOptions = {}): void {
  const skipFocus = NO_FOCUS && options.firstOfLaunch === true
  // Electron's type declarations only put 'ready-to-show' on BrowserWindow's
  // typed event union; BaseWindow's own doc doesn't enumerate it either.
  // Verified empirically that it fires on BaseWindow all the same -- a
  // type-declaration gap, not a runtime one. Narrow cast, not a cast of
  // `win` to the wrong class.
  //
  // 'ready-to-show' does not fire reliably -- or fires very late -- when
  // the chrome view loads `chromeUrl` from electron-vite's dev server
  // rather than the built file, which reads as
  // "no window ever appears": the window exists the whole time, `show()`
  // is just never called. A short fallback timer closes the gap; `shown`
  // guards against calling `show()` twice if 'ready-to-show' fires late,
  // after the fallback already ran.
  let shown = false
  let releasePaint: (() => void) | undefined
  function showOnce (): void {
    if (shown || win.isDestroyed()) return
    shown = true
    if (skipFocus) {
      // The one thing a real launch under a virtual display CAN check --
      // there is no window manager there to take OS focus FROM, so
      // isFocused() cannot tell showInactive() apart from show(). See
      // test/window/e2e-window-no-focus.test.ts, which asserts this line runs
      // instead. Do not remove as "stray debug output". Only the launch's
      // first window can reach this branch (`skipFocus` above) -- a second
      // window opened under the same switch still takes focus.
      console.log('[window] ORIVON_WINDOW_NO_FOCUS=1 -- showInactive()')
      win.showInactive()
    } else if (options.inactive === true) {
      win.showInactive()
    } else {
      win.show()
    }
    // Re-asserted after show, not just passed to the constructor. A window
    // manager may shrink a window to the display's work area as it maps it,
    // and a work area can be reported far smaller than the monitor (on X11
    // Chromium clips the primary's to the single _NET_WORKAREA rectangle,
    // short on a multi-monitor layout with mixed heights). The constructor
    // size loses that argument; a setBounds once
    // the window is mapped is honoured. Harmless where the first size
    // already stuck -- it sets what is already set.
    if (!kiosk) {
      win.setBounds(initialBounds)
      if (options.maximized === true) win.maximize()
    }
    // After the show: the page then stays visible by the window's own state, with no moment hidden between.
    releasePaint?.()
    if (options.firstOfLaunch === true) markStartup('windowShown')
    options.onShown?.()
  }
  if (options.firstOfLaunch !== true && options.inactive !== true) {
    showOnce()
    return
  }
  releasePaint = options.holdPaint?.()
  ;(win as unknown as { once: (event: 'ready-to-show', cb: () => void) => void })
    .once('ready-to-show', () => {
      if (options.firstOfLaunch === true) markStartup('chromeReadyToShow')
      showOnce()
      options.onPainted?.()
    })
  setTimeout(showOnce, 1000)
}
