// What a feature declares to put Orivon HTML above the page, and what the
// per-window host offers back. The host is ./overlay-host.ts; a feature adds
// one OverlayDef here (./overlays.ts) and one page in src/renderer/overlay/.
import type { WindowContext } from '../shell/window-context.js'

export type OverlayPlacement =
  /** Under a chrome rectangle (a toolbar button, a tab), `width` wide. */
  | { kind: 'anchor', width: number, align: 'left' | 'right' | 'center' }
  /** Under the rectangle, as wide as it is (the address bar). */
  | { kind: 'anchor-width' }
  /** Inside the tab area (a find bar, tab search, a sheet). `margin` keeps the sheet that far inside the area on each side, so its width is the smaller of `width` and the area's less twice the margin. */
  | { kind: 'area', at: 'top-right' | 'top-center' | 'center', width: number, margin?: number }
  /** Beside the page, taking the strip of the window the page area leaves free (see `dockBounds`): full height, and the content never decides its size. */
  | { kind: 'dock' }
  /** Over the whole page area (the pane of the tab in front, in a split window), whatever the content's height. `scope: 'tab-area'` takes the whole tab area instead, both panes of a split window. */
  | { kind: 'pane', scope?: 'tab-area' }
  /** Exactly the rectangle `show` or `reanchor` was given, in window pixels, with corners `radius` px round: a feature that places the view itself, at a size its content decides. The page's height reports are ignored. */
  | { kind: 'exact', radius: number }

/** A chrome rectangle in the chrome view's client pixels, which are window-content pixels too. */
export interface OverlayAnchor { x: number, y: number, width: number, height: number }

export type OverlayCloseReason = 'request' | 'escape' | 'blur' | 'tab-switch' | 'navigation' | 'layout' | 'replaced' | 'window-closed'

/** Which events dismiss an overlay. `layout` is a window resize, a chrome height change or HTML fullscreen; without it the overlay is repositioned instead. */
export interface OverlayCloseOn { blur: boolean, tabSwitch: boolean, navigation: boolean, layout: boolean }

export const CLOSE_LIKE_POPUP: OverlayCloseOn = { blur: true, tabSwitch: true, navigation: false, layout: true }
export const CLOSE_LIKE_BAR: OverlayCloseOn = { blur: false, tabSwitch: true, navigation: false, layout: false }

export interface OverlayDef {
  /** Also the renderer page key and `?overlay=<name>`. */
  readonly name: string
  readonly placement: OverlayPlacement
  /** Which pre-paint background the view gets: the panel and menu colours of a popover, `page`, the colour of an Orivon page, or `clear`, none at all (a view whose page paints a translucent wash over what lies under it). */
  readonly surface: 'panel' | 'menu' | 'page' | 'clear'
  readonly focus: 'take' | 'never'
  /** A popup closes the other popups; bars coexist below them; a cover lies under every bar, adopted panel and popup, and is not a popup. */
  readonly layer: 'cover' | 'popup' | 'bar'
  /** A cover that dims the page and holds the person's input away from it: the host stacks it above every other cover, so a cover of another tab lying beside it never draws over it. */
  readonly blocksInput?: true
  /** A question the person answers: an extension's popup never lies over it. */
  readonly question?: boolean
  readonly closeOn: OverlayCloseOn
  /** What happens to the view when the overlay closes. `fresh` destroys it at once (one built ahead of a click that never comes, after ten seconds). `warm` keeps it for the next show and
   * destroys it once it has stayed closed for a minute (a view prewarmed and never shown goes the same way); a show or a
   * prewarm before then keeps it. `resident` keeps it for the life of the window: for an overlay the person types into
   * the moment it opens, which must never wait for a renderer to start. */
  readonly keep: 'fresh' | 'warm' | 'resident'
  /**
   * Content height in px, clamped to the room left: initial 180, min 120, max 460 by default. `fillView` is for a page whose own height
   * follows the view's: a window resize asks for `max` again, so the view takes whatever room there is.
   */
  readonly height?: { initial?: number, min?: number, max?: number, fillView?: boolean }
  /** Runs once per window, on first use. */
  readonly attach: (win: OverlayWindow) => OverlayHandler
}

export interface OverlayWindow extends WindowContext {
  /** Sends an event to this overlay's page. */
  send: (event: unknown) => void
  /** Closes this overlay. */
  close: () => void
  /** Makes a `never` overlay hold the keyboard from now until it closes, for one that shows a text box the person clicks into. Does nothing for one already taking focus. The host always supplies it; a test's fake window may leave it out. */
  takeFocus?: () => void
  /** Gives the keyboard to this overlay's own page, whatever view holds it now: for a handler that placed a view of its own over it. Does nothing once it is closed. The host always supplies it; a test's fake window may leave it out. */
  focusView?: () => void
  /** Makes the keyboard go to the window's own chrome, and not to whatever held it, when this overlay closes: for a handler whose sheet must not show the page behind it a focus event. Called while the overlay is open; does nothing once it is closed. The host always supplies it; a test's fake window may leave it out. */
  returnFocusToChrome?: () => void
  /** Where this overlay's own view sits in the window, and its page's zoom factor; null when it has no view. For a handler that places a view of its own over it. The host always supplies it; a test's fake window may leave it out. */
  viewBounds?: () => { readonly bounds: { readonly x: number, readonly y: number, readonly width: number, readonly height: number }, readonly zoom: number } | null
  /** The tallest this overlay's view can be now: its `height.max`, cut to the room the window and the anchor leave it, and never under its `height.min`. It comes from the window alone, never from the page's height reports, so a page that bounds its own card by it does not make the height it reports chase itself. The host always supplies it; a test's fake window may leave it out. */
  room?: () => number
}

/** A key press seen by an overlay's own page before the page does. */
export interface OverlayKey { readonly key: string, readonly isAutoRepeat: boolean }

export interface OverlayHandler {
  /** Its result goes to the page on every show. The payload is the chrome's, unvalidated: check every field as `request` does. */
  show?: (payload: unknown) => unknown
  /** Untrusted: the page sends anything, so validate every field and run only listed commands. */
  request: (command: unknown) => unknown
  /** Runs once the overlay is closed. What `send` says from here still reaches a page that is ready, as its last word (a warm view stays, hidden); a page not ready yet is told nothing. */
  closed?: (reason: OverlayCloseReason) => void
  /** Runs for every key pressed down in this overlay's page, before the page sees it; returning true drops the key. */
  key?: (key: OverlayKey) => boolean
  /** Runs when this overlay's view takes the keyboard, which a press on it does. It runs inside the focus change itself, before the page that lost the keyboard has reported anything and before the host hands the keyboard back to a `never` overlay's page. */
  focused?: () => void
  /** Runs after the host has repositioned this open overlay: a window resize, a chrome height change or HTML fullscreen that did not close it. */
  moved?: () => void
  /** Runs each time the host has put this open overlay's view back on top of its layer, which it does whenever any overlay of the window is shown or joins: the place to lift a view of its own that must stay over the overlay (a panel an integration draws in a sheet's body). */
  restacked?: () => void
  /** True while what is open must not be closed by a toggle (an unanswered question a button shares a name with): the toggle then does nothing. */
  holdsOnToggle?: () => boolean
  /** True while what is open is about more than the page under it: a new page then leaves it open, whatever `closeOn.navigation` says. */
  staysOnNavigation?: () => boolean
  /** Runs once when the window is gone, whether or not the overlay was open: the place to drop a subscription to anything that outlives the window. */
  disposed?: () => void
}

/** `ShellWindow.overlays`. */
export interface OverlayHost {
  show: (name: string, anchor?: OverlayAnchor, payload?: unknown) => void
  /** `pressedAt`, when the toggle is the click of a press the person made, is that press's time on main's clock (see ../shell/press-stamps.ts): the toggle is then the echo of a blur-close that happened at or after it, however long the button was held. */
  toggle: (name: string, anchor?: OverlayAnchor, payload?: unknown, pressedAt?: number) => void
  /** Without a name, closes every popup. */
  close: (name?: string) => void
  isOpen: (name: string) => boolean
  /** The page of an open overlay, to ask it about the keyboard or hand it over; undefined while closed or before it has a view. */
  page: (name: string) => { isFocused: () => boolean, focus: () => void } | undefined
  /** Whether a popup is up: a popup-layer overlay, or a legacy panel the host adopted (the site-info and Available networks popups). */
  popupOpen: () => boolean
  /** The control an open overlay hangs from has moved (the address pill, after a resize): it is placed under it again. */
  reanchor: (name: string, anchor: OverlayAnchor) => void
  /** Builds the overlay's view ahead of a show that usually follows (the pointer rests on its button), whatever its `keep`. */
  prewarm: (name: string) => void
  send: (name: string, event: unknown) => void
  /** Hides and shows each overlay on screen in one turn, covers last, and returns their names in that order. The chrome is shown again by it when a full-width overlay left the chrome reading hidden (README.md's Design notes). */
  reshow: () => readonly string[]
}

/**
 * What a page's first `ready` call is answered with: the show result it has not seen yet, if a show is waiting,
 * and the events sent while it loaded. The page takes the show first, then the events, so an event is never
 * seen by a page that has not yet been told what it is showing.
 */
export type OverlayReady = ({ shown: false } | { shown: true, payload: unknown }) & { events?: unknown[] }
