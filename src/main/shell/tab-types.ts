// The shapes TabManager pushes to the chrome UI -- split out of tabs.ts
// (see that directory's README, `## Design notes`) once the swap-on-
// navigate fix pushed that file over Rule 2's 500-line limit. These are
// wire-format types with no logic of their own; tabs.ts re-exports them so
// every existing `from './tabs.js'` import keeps working unchanged.
import type { BaseWindow, LoadURLOptions, View, WebContents, WebContentsView } from 'electron'
import type { FrameState } from './split-controller.js'
import type { WrittenName } from '../../protocols/name-forms.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { Connection } from '../browsing/connection.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import type { InternalPageRegistry } from '../pages/internal-registry.js'
import type { OuterHistory } from './tab-outer-history.js'
import type { DevToolsGate } from '../devtools/devtools-service.js'
import type { Attention } from '../downloads/download-attention.js'
import type { TabLifecycle } from './tab-lifecycle.js'
import type { ShellServices } from './shell-services.js'
import type { CommandId } from '../shortcuts/commands.js'
import type { DisplaySurfaceKind } from '../display-capture/types.js'
import type { SiteKind } from '../site-settings/kinds.js'
import type { TunnelMark } from '../route/tunnel-mark.js'
import type { TunnelKind } from '../route/route-state.js'
import type { TabTunnelChoice } from '../route/tab-tunnel.js'
import type { HeldRoute } from './held-route.js'
import type { SleepingTab, TabGroupState } from './tab-extra-types.js'

/** What the person typed in the address field on a tab and has not sent: the text, and the address of the tab's page then. */
export interface AddressDraft {
  readonly text: string
  readonly at: string
}

export interface TabState {
  id: string
  url: string
  /** `url` as the address bar shows it: a protocol's address such as `ipfs://<cid>/` where `url` is the https URL serving it. */
  displayUrl: string
  /** Set when `displayUrl` is a name written with a sign: the labels in front of the one at the sign, and the site's own name, for the bar to tone them. Absent otherwise. */
  written?: WrittenName
  title: string
  canGoBack: boolean
  canGoForward: boolean
  loading: boolean
  /** A data: URL, or null (no real favicon yet -- the chrome renders a
   * generic globe). Never the source https:// URL directly -- see
   * favicon-fetch.ts's header for why the fetch happens in main. */
  favicon: string | null
  /** True for the dashboard (a fresh tab's real content, src/renderer/
   * newtab/) or the literal about:blank fallback (a rejected navigation
   * lands here, never the dashboard -- see tabs.ts's resolveTarget()) --
   * both mean "nothing the user meaningfully typed or navigated to yet".
   * The chrome renderer uses this to blank the address bar, skip the
   * secure/insecure dot, and guard the bookmark toggle, replacing what
   * were literal `tab.url === 'about:blank'` checks before the
   * dashboard existed.
   *
   * NOT simply `url === dashboardUrl`: in dev mode `dashboardUrl` is a
   * plain http://localhost:PORT/... address, which `sanitizeDirectUrl` does
   * not reject, so an ordinary page could steer an UNRELATED tab's URL to
   * match it (window.open(), or a same-page redirect) and get "new tab"
   * treatment on content that was never the dashboard. Gated on
   * TabRecord.isDashboardTab too (tabs.ts), which only a view made for the
   * dashboard can hold, never a URL alone. That flag also makes the tab the
   * new tab before the dashboard has committed an address (`url` is still
   * empty), so the chrome never draws a tab it cannot tell is the new tab. */
  isNewTab: boolean
  /** The tab shown beside this one in a split, or null. */
  splitWith: string | null
  /** One of the shell's own pages (Settings, History, ...). It has no site: no shield, no permissions, nothing to bookmark. */
  isInternal: boolean
  /** What the address bar may say about the connection: a warning, a mark for a local file, or nothing (browsing/connection.ts). */
  connection: Connection
  /** Set while the address bar shows an address the tab waits for, not the page the tab still holds: one a typed search is loading (`TabRecord.typedSearch`), or one whose sign-in the person has to answer (signals/pending-address.ts). The chrome draws no mark, permission or connection state for that address, since nothing of it has been checked, and no command that acts on a site takes the tab for one (tab-address.ts's `addressIsPending`). Absent when not. */
  addressPending?: true
  /** Kept at the strip's start, narrow, and not closed by accident. */
  pinned: boolean
  /** The page's sound is switched off. */
  muted: boolean
  /** The page's site is set to be silent and the page is making sound: the mute is the site's, not the tab's. Absent when not. */
  siteMuted?: boolean
  /** The page is making sound now. */
  audible: boolean
  /** Why the page's renderer died (`render-process-gone`'s reason), or null while it lives. */
  crashed: string | null
  /** The id of the group the tab is in. Absent reads as no group. */
  group?: string | null
  /** The tab's page is not loaded: it is waiting to be woken. Absent reads as false. */
  sleeping?: boolean
  /** The page looks like an article the reader view can show. Absent reads as false. */
  readable?: boolean
  /** What the page is sharing with the person's screen, while it shares (its newest share). Absent when it is not sharing. */
  sharing?: DisplaySurfaceKind
  /** What the app's page says about a long piece of work: 0 to 1, or `busy`. Absent when it says nothing. */
  progress?: number | 'busy'
  /** The app page's badge: a count, or a dot. Absent when it has none. */
  badge?: number | 'dot'
  /** Another page is showing this tab's contents. Absent reads as false. */
  shared?: boolean
  /** The page is a blank one in a tab that is not the dashboard's, in whatever session: a popup a page opened with no address, or one whose first page has not committed (`popupWithOpener`), which the page writes into, or a tab whose address was refused. It is not the new tab the tunnel button is about, and it has no button. Absent reads as false. */
  blankPage?: boolean
  /** The tunnel the tab was told to send every website it opens through (`socks5`, an installed tunnel's key), or `direct`. Absent when it has none. */
  tunnelChoice?: TabTunnelChoice
  /** The unsent text of the address field on this tab, which a window that is given the tab puts back in its own field. Absent when there is none. */
  addressDraft?: AddressDraft
}

/** What TabManager itself knows. Bookmarks are a separate store
 * (bookmarks.ts) that window.ts composes alongside this into the full
 * ShellState pushed to the chrome view -- TabManager has no reason to
 * know bookmarks exist. */
export interface TabsSnapshot {
  tabs: TabState[]
  activeTabId: string | null
}

/** What the toolbar's downloads button draws: whether it shows, the ring, and the dot. */
export interface DownloadsButtonState {
  readonly shown: boolean
  /** Downloads running or paused. */
  readonly active: number
  /** Share done across those that know their size; null when none does. */
  readonly fraction: number | null
  /** Everything running is paused. */
  readonly paused: boolean
  readonly attention: Attention
}

export interface ShellState extends TabsSnapshot {
  /** The active tab's address is in the bar or in Other bookmarks: the star shows it. */
  bookmarked: boolean
  /** Whether the bookmarks bar is shown: main decides (it sizes the chrome view to match) and the page follows. */
  bookmarksBar: boolean
  /** The active page's zoom, when it differs from what a site gets by default; otherwise null. */
  zoomPercent: number | null
  /** What the active page was asked for and the answer it got, for the address bar's chip; empty when nothing was. */
  siteAccess: ReadonlyArray<{ readonly kind: SiteKind, readonly state: 'allowed' | 'blocked', readonly label: string }>
  /** How many windows the active page tried to open and was refused, for the pop-up chip. */
  popupsBlocked: number
  /** How many files the active page asked the verifier for and did not get, for the address bar's chip that says the page is not whole. */
  filesFailed: number
  /** The active page's own screen share, for the address bar's chip; null when it is not sharing. */
  sharing?: { readonly kind: DisplaySurfaceKind, readonly origin: string, readonly count: number } | null
  /** Whether the active page's site has JavaScript, images or sound switched off, for the mark on the address bar's key. */
  contentBlocked: boolean
  /** Whether the active page is an installed app whose name points at a version the person has not taken: the dot on the key. */
  updateOffered: boolean
  /** Whether the active page goes through the tunnel (`../route/tunnel-mark.ts`), for the colour of the address bar's tunnel button. */
  tunnel: TunnelMark | null
  /** The tunnel the active page goes through, when it is on one: what the tunnel button names. */
  tunnelVia: TunnelKind | null
  /** Whether the tab in front is the one the tunnel button is about: its own tunnel choice decides where its sites go and the button opens the tab's list (`tunnel-popover-tab.ts`). Not so for an installed app, nor a page in a session an app or a temporary route made. */
  tunnelByTab: boolean
  /** The name of the tunnel `tunnelVia` is, where it is known. */
  tunnelName?: string
  /** The dot on the Available networks button: green while a node runs, amber while one starts or syncs, red when one the person switched on failed, none when nothing runs. */
  networksDot: 'green' | 'amber' | 'red' | 'none'
  /** Payments running or waiting for the person, for the badge on the wallet button. Absent reads as none. */
  paymentsInProgress?: number
  /** Which profile this window is, for the chip beside the menu. */
  profile: { name: string, color: string, isPrivate: boolean, tunnel?: string, shown: boolean }
  /** The extensions loaded now, and whether the toolbar shows the Extensions button (`toolbar.extensions`). */
  extensions: { enabled: number, shown: boolean }
  /** The downloads button: whether it shows, its ring and its dot (`toolbar.downloads`). */
  downloads: DownloadsButtonState
  /** Whether the toolbar shows the Home button (`toolbar.home`). */
  homeButton: boolean
  /** What the active page has waited on for half a second or more, for the address bar's status chip (`state/integration-wait.ts`). Absent or null when it waits on nothing. */
  integrationWait?: { readonly text: string } | null
  /** Whether the address bar shows the literal address when it is not being edited (`addressBar.showFullUrl`). */
  showFullUrl: boolean
  /** Which list an address-bar search goes to (`search.mode`), and the name of each list's engine, so the control can say what a switch does; the Web2 name is empty for an address of the person's own that is none of the engines. */
  searchMode: 'web3' | 'web2'
  searchWeb3Name: string
  searchWeb2Name: string
  /** The key caps bound to the commands the chrome names in a tooltip, or null when one is cleared. */
  shortcutKeys: { readonly 'aiAgent.toggle': readonly string[] | null, readonly 'nav.home': readonly string[] | null, readonly 'page.reader': readonly string[] | null, readonly 'sidePanel.toggle': readonly string[] | null, readonly 'tab.search': readonly string[] | null }
  /** What the active tab's sign-in form can use, for the address bar's password button (src/main/passwords/). */
  logins: { readonly count: number, readonly offer: boolean, readonly signUp: boolean }
  /** The tab groups of this window, in strip order. Absent reads as none. */
  groups?: TabGroupState[]
  /** Whether the toolbar offers the AI agent's panel (an agent is chosen) and whether the side panel shows it. Absent reads as not offered. */
  aiAgent?: { open: boolean }
  /** Whether the side panel is open, and on which side. Absent reads as closed. */
  sidePanel?: { open: boolean, side: 'left' | 'right', minWindow: number }
  /** Which toolbar buttons are shown, by button id. Absent reads as every button. */
  toolbar?: Record<string, boolean>
  /** The interface scale, 1 being 100%. Absent reads as 1. */
  uiScale?: number
  /** What pointing at a tab shows. Absent reads as the preview. */
  hoverCard?: 'off' | 'text' | 'preview'
  /** Whether the window fills the screen (not a page's own HTML fullscreen). Absent reads as false. */
  fullScreen?: boolean
}

export interface Bounds {
  x: number
  y: number
  width: number
  height: number
}

/** What the window around the tabs gives them: window.ts supplies it. */
export interface TabShell {
  /** The window a tab's dialogs and menus attach to. */
  readonly window: BaseWindow
  /** A tab's page entered or left HTML fullscreen. */
  htmlFullscreenChanged: (id: string, entered: boolean) => void
  /** The tab currently holding the whole window, if any (`HtmlFullscreen.tabId`, ../fullscreen.ts):
   * the one place that state lives. Absent in tests that never raise HTML fullscreen. */
  fullscreenTabId?: () => string | null
  /** The URL that searches for a query, under the chosen search engine. Absent in tests: the default engine. */
  searchUrl?: (query: string) => string | undefined
  /** Where a tab opened as one of the shell's own pages is recorded. Absent in tests. */
  internalPages?: InternalPageRegistry
  /** Developer tools for a tab. Absent in tests: no "Inspect". */
  devtools?: DevToolsGate
  /** What is drawn behind two panes. Absent in tests, and a window that never splits never makes it. */
  backdrop?: SplitBackdrop
  /** Where a tab's creation, activation, closing and view replacement are
   * reported (tab-lifecycle.ts). Absent in tests: nothing outside the tab
   * collection hears about them. */
  tabLifecycle?: TabLifecycle
  /** Opens `url` as the only tab of a brand new window in this same process
   * -- so a private window's new window is private too (window.ts makes
   * every window the same way, from the same `services`). Absent in tests.
   * `loadOptions` -- see popups.ts's `loadOptionsFor`'s own doc. `tunnelChoice` is the opening tab's, which the new window's tab keeps. */
  openWindow?: (url: string, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => WebContents
  /** Makes Chromium's own popup webContents, already in `partition`, the only tab of a brand new window in this same
   * process: what `openWindow` is for an open that carries a guest to adopt (popups.ts's `windowOpenHandler`).
   * Absent in tests. */
  adoptWindow?: (view: WebContentsView, partition: string | undefined, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => void
  /** What every window of the process shares, for view-level code that needs a setting or a store (the context menu). Absent in tests. */
  services?: ShellServices
  /** Runs a command on this window, as a key or a menu row would. Absent in tests: nothing runs. */
  runCommand?: (id: CommandId) => void
  /** Gives the keyboard back to the chrome's page, unless it already holds it. Absent in tests. */
  focusChrome?: () => void
  /** Whether the welcome screen is over this window. Absent in tests: it never is. */
  coveredByIntro?: () => boolean
  /** Says a local file was not opened (`TabOpener.openLocalFile`). Absent in tests. */
  localFilesRefused?: () => void
  /** Tells the person a posted form stayed behind when its tab moved to another session. Absent in tests. */
  formNotSent?: () => void
}

/** The view behind two panes: the divider, and the place a dragged tab would go. */
export interface SplitBackdrop {
  /** Made when first asked for. */
  readonly view: View
  update: (state: FrameState) => void
}

/** What the per-view wiring in tab-view.ts needs back from the TabManager
 * that holds the tab.
 *
 * An explicit surface rather than the class itself: that wiring is about ONE
 * view's lifetime, and keeping it honest about what it touches is what lets it
 * live outside the tab collection at all. `forgetTab` is the crash path,
 * `openTab` and `adoptPopup` the two ways a page opens a tab -- all
 * deliberately narrower than the methods behind them. */
export interface TabViewHost {
  /** Says a posted form was not carried to the tab's new session. Absent without a window around the tabs. */
  readonly formNotSent?: () => void
  readonly preloadPath: string
  readonly broker: Broker | undefined
  /** Tells "still showing the dashboard" from "navigated away", in `wireView`'s did-navigate. Never enough to decide that a tab IS the dashboard: `TabRecord.isDashboardTab` owns that, and only a view made for the dashboard can hold it. */
  readonly dashboardUrl: string
  /** Undefined without a window around the tabs; a tab then shows no dialog or menu. */
  readonly window: BaseWindow | undefined
  /** Passed straight through from TabShell -- tab-view.ts's repartitionView()
   * fires `viewReplaced` on it directly, since that is the one lifecycle
   * event this seam raises outside tabs.ts itself. */
  readonly tabLifecycle: TabLifecycle | undefined
  /** Whether the tab's view is on screen: it is the tab in front, or the other pane beside it. */
  isShown: (id: string) => boolean
  /** Puts another view on screen in the place of the tab's current one: what a tab moving to another session does. */
  attachView: (id: string, view: WebContentsView) => void
  /** The tab's page committed a new document: a pane's page is checked against its bounds again. */
  paneCommitted: (id: string) => void
  /** The person pressed in the tab's page. In a split, that makes it the pane they are in. */
  paneClicked: (id: string) => void
  /** "Open Link in Split View": the link opens in a new tab beside this one. */
  openInSplit: (id: string, url: string) => void
  /** The tab's own reload, which restarts a navigation that has not committed (tab-navigation.ts's reloadTab). */
  reload: (id: string) => void
  /** The tab's own Back and Forward, which reach the pages its view does not hold (tab-navigation.ts's goBack). */
  back: (id: string) => void
  forward: (id: string) => void
  emitState: () => void
  captureFavicon: (id: string, record: TabRecord, favicons: string[]) => Promise<void>
  forgetTab: (id: string) => void
  /** `active` false leaves the tab strip's current tab in front: a middle
   * click or a plain ctrl+click, from popups.ts's `windowOpenHandler`. `loadOptions` -- see
   * popups.ts's `loadOptionsFor`'s own doc. Returns the new (or, at the tab ceiling, the existing
   * active) tab's webContents, so a no-guest popup open can adopt a correctly-partitioned,
   * sanitized tab instead of building its own unpartitioned view. `tunnelChoice` is the opening tab's: every tab a page
   * opens keeps it, and the new tab is made in the session it calls for before its first load. */
  openTab: (url: string, active?: boolean, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice) => WebContents | undefined
  /** Makes Chromium's own popup webContents, already in `partition`, a tab.
   * `active`, `tunnelChoice` -- see `openTab`'s own doc. */
  adoptPopup: (view: WebContentsView, partition: string | undefined, active?: boolean, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => void
  /** A same-origin blob: URL in `partition` (the opener's own) -- popups.ts's own doc.
   * `active`/`loadOptions`/`tunnelChoice` -- see `openTab`'s own doc. */
  openBlobTab: (url: string, partition: string | undefined, active?: boolean, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => WebContents | undefined
  /** `url`, a local file, in a new tab of the local-files session: popups.ts's own doc. */
  openLocalFile: (url: string, active?: boolean) => Promise<WebContents | undefined>
  /** `url` in a new window instead of this one -- a shift-click (popups.ts's `windowOpenHandler`).
   * `loadOptions` -- see popups.ts's `loadOptionsFor`'s own doc; `tunnelChoice` -- see `openTab`'s. Undefined when the shell has none
   * (tests): the caller opens an ordinary tab here instead. */
  openWindow: (url: string, loadOptions?: LoadURLOptions, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => WebContents | undefined
  /** Chromium's own webContents for a shift-click, made the only tab of a new window: `openWindow`'s counterpart for an
   * open that arrives with a guest. Undefined when the shell has none (tests): the caller adopts it as a tab here. */
  adoptWindow?: (view: WebContentsView, partition: string | undefined, tunnelChoice?: TabTunnelChoice, held?: HeldRoute) => void
  atCapacity: () => boolean
  htmlFullscreenChanged: (id: string, entered: boolean) => void
  /** The window is closing: nothing more is made or shown for it. */
  isClosing: () => boolean
  readonly devtools: DevToolsGate | undefined
  /** `TabShell.services`: undefined in tests. */
  readonly services: ShellServices | undefined
  /** Runs a command on the window holding this tab; does nothing without a shell. */
  runCommand: (id: CommandId) => void
}

/** One live tab, as TabManager and the per-view wiring in tab-view.ts both
 * see it. Exported so that wiring can live outside the class. */
export interface TabRecord {
  /** The manager and window this tab belongs to, read AT CALL TIME by every
   * handler `wireView` attaches. Reassigned when a tab moves to another
   * window, so the handlers already on its views follow it there; a handler
   * that captured the host would keep acting for the window the tab left. */
  host: TabViewHost
  /** Mutable, not readonly: repartitionView() (see navigate()) replaces
   * this with a fresh WebContentsView whenever a navigation changes the
   * tab's origin -- Electron fixes a partition at construction, so
   * changing it is only possible by swapping the whole view. */
  view: WebContentsView
  favicon: string | null
  /** The origin of the PAGE that declared `favicon` -- never the favicon
   * resource's own origin (a CDN, commonly), which shouldClearFavicon
   * (favicon.ts) compares this against on every navigation. */
  faviconOrigin: string | null
  /** The candidate the newest favicon capture is trying: a capture that
   * finds another value here lost to a newer icon set and must not write
   * `favicon` (favicon.ts's captureFaviconInto). */
  pendingFaviconUrl: string | null
  /** The partition currently assigned to `view`, or undefined for the
   * shell's own default session -- kept alongside `view` so navigate()
   * can tell "did the origin actually change" without re-deriving it from
   * `view.webContents.getURL()`, which may still reflect an in-flight
   * navigation. */
  partition: string | undefined
  /** True only for a tab showing the dashboard. Starts from createTab()'s
   * own `isDashboard` decision and goes false the moment the tab shows
   * anything else. It comes back true only in a view made for the dashboard
   * (`dashboardViews`), when Back or Forward reaches that page again: never
   * from a URL alone, which a page could influence (see TabState.isNewTab's
   * own doc comment: `this.dashboardUrl` is a plain http:// address in dev
   * mode, which a page could otherwise steer an unrelated tab's
   * `wc.getURL()` to match). */
  isDashboardTab: boolean
  /** The address of the integration dashboard this tab was opened as; absent for Orivon's own new tab (`TabViewHost.dashboardUrl`). Read with `dashboardUrlOf`, so a tab showing either is told apart from one that navigated away the same way. */
  dashboardUrl?: string
  /** The shell's own page this tab was opened as, or null. Set only by
   * `TabManager.openInternal`; cleared when the tab navigates to a website. */
  internalPage: InternalPageId | null
  /** The views this tab has left, emptied to about:blank and kept, keyed by
   * `parkKeyFor` (tab-parking.ts): one per app, and one for the websites of the
   * shared session. Coming back reuses it: a page's sessionStorage lives in its
   * view, and a fresh one would lose what the page left there, an OIDC login's
   * state among it. Filled and emptied by tab-parking.ts's repartitionView();
   * closing the tab closes whatever is still here. */
  parkedViews: Map<string, WebContentsView>
  /** Kept at the strip's start. Set by the pin feature; travels with the tab to another window. Absent reads as false: the factory sets it, a test's hand-made record need not. */
  pinned?: boolean
  /** The tab's sound is switched off; applied to whichever webContents the tab shows (tab-signals.ts's `apply`). Absent reads as false. */
  muted?: boolean
  /** Why the renderer died, or null. Set from `render-process-gone`, cleared on the next load. Absent reads as null. */
  crashed?: string | null
  /** The id of the tab's group. Absent reads as null. */
  groupId?: string | null
  /** When the tab last stopped being the one in front, in milliseconds since the epoch. Absent until it has been. */
  lastActiveAt?: number
  /** What a tab put to sleep keeps; its view is blank meanwhile. Absent reads as null. */
  sleeping?: SleepingTab | null
  /** Set on a reader tab: the id of the tab it was made from, and the address of the page it was read from. Absent reads as null. */
  reader?: { source: string, address?: string } | null
  /** The main frame's address while a navigation has started and not yet committed, failed or stopped (inflight-url.ts). Absent when none is in flight. */
  inflightUrl?: string
  /** Where that navigation leads now: `inflightUrl`, or the address a redirect of it has led to. Absent when none is in flight. */
  inflightTarget?: string
  /** The address a search the person typed is loading, from the typing until the load commits, fails, stops or is taken at once in the document it is in, or a view swap loads another address (inflight-url.ts clears it where `inflightUrl` clears; tab-parking.ts's swap). The address bar and the tab's title show it meanwhile, in place of the page the tab still holds, and only while `inflightUrl` is this address (tab-state.ts). Never set for a page's own navigation or a typed address, only for text the address bar read as a search. Absent when none. */
  typedSearch?: string
  /** Set on a tab that began as a popup a page opened with an opener (`popup-with-opener.ts`): the view Chromium made for it. While that is still the tab's `view` and it has committed nothing, the page that opened it can write into its empty document, which `webContents.opener` cannot say once that page has cut the link. Absent on a tab the browser opened itself and on one a link with a target opened. */
  popupWithOpener?: WebContentsView
  /** The temporary routed session this tab last left an app for, so Forward onto that page opens it in the same session and never directly (leaving-route.ts). */
  routedAway?: string
  /** The routed session this popup, or tab opened from one, is held in (`./held-route.ts`); it counts while the tab's view is in that session. */
  heldRoute?: HeldRoute
  /** The pages of the tab's history that its view does not hold (tab-outer-history.ts). Absent reads as none. */
  outer?: OuterHistory
  /**
   * The tunnel the tab sends every website it opens through, or `direct` for none (`../route/tab-tunnel.ts`). It lasts until the
   * tab closes, goes to every tab the tab opens, comes back with a restored tab and is never written as a website's entry. Absent
   * when the tab has none: its websites follow their own entries. What a visit leaves on disk is only the origin, listed as storage
   * kept apart in the profile it ran in (`tab-tunnel-facts.ts`'s `noteTabVisit`), so that Settings and Clear browsing data reach it.
   */
  tunnelChoice?: TabTunnelChoice
  /** The unsent text of the address field on this tab, as the chrome last told it (`actions/address-draft.ts`): the field belongs to a window, so the text travels on the tab. Absent when there is none. */
  addressDraft?: AddressDraft
}
