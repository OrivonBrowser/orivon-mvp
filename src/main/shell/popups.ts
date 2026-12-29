// window.open() and target=_blank in a browser whose windows are tabs. A
// popup the page can talk to (window.open returning a real window, with
// `opener` set) is Chromium's own new webContents adopted into a tab; any
// other open is an ordinary new tab. README.md's Design notes say why a
// popup keeps its opener's session.
import { WebContentsView } from 'electron'
import type { HandlerDetails, LoadURLOptions, WebContents, WebPreferences, WindowOpenHandlerResponse } from 'electron'
import { localFileKey, originFromUrl } from '../../broker/policy/origin.js'
import { ADDRESSES } from '../../protocols/address.js'
import { isOrvintLink } from '../../protocols/links/orvint.js'
import { sanitizeDirectUrl } from '../browsing/omnibox.js'
import { readableScheme } from '../sessions/external-links.js'
import type { Leave } from '../route/leave-decision.js'
import { sessionRoutesLike } from '../route/site-routes.js'
import { isTemporaryRoutePartition } from '../route/temporary-routes.js'
import type { LeaveChoice } from './leaving-route.js'
import type { HeldRoute } from './held-route.js'
import { noteOpenedByPage } from './opened-by-page.js'
import { loadForPage, noteStarter } from './page-started-load.js'
import { MAX_TABS } from './tab-limits.js'
import type { GateRequest } from './page-window/gate.js'

export type PopupRoute = 'adopt' | 'new-tab'

export interface PopupOpener {
  readonly url: string
  readonly partition: string | undefined
  /** True when the opener's page is a website's that was open when its origin became an app that runs where websites run: its view was built without the app-tab flag. */
  readonly websitePageOfApp?: boolean
  /** Set when what this page opens into its own session is held there (`./held-route.ts`): the page is a routed one's, or is held itself. */
  readonly route?: HeldRoute
}

/** Whether the open names window features: a page's own popup does, a link opened into a window (a shift-click) never does. */
function hasWindowFeatures (details: Pick<HandlerDetails, 'features'>): boolean {
  return typeof details.features === 'string' && details.features.trim() !== ''
}

/** A window feature that severs the opener, matched as a whole name. */
function seversOpener (features: string): boolean {
  return features.split(',').some((feature) => {
    const name = feature.split('=')[0]?.trim().toLowerCase()
    return name === 'noopener' || name === 'noreferrer'
  })
}

/** Whether `url` is a blob: URL minted by `opener`'s own origin -- the only case one is safe to
 * open at all: its bytes live only in the storage partition that minted it, resolvable there and
 * nowhere else. Exported so `windowOpenHandler`'s no-guest branch can ask the identical question
 * `routePopup` already asked, to route it to `openBlobTab` instead of `sanitizeDirectUrl`'s refusal. */
export function blobMintedByOpener (url: string, opener: PopupOpener): boolean {
  if (!url.startsWith('blob:')) return false
  const minter = originFromUrl(url.slice('blob:'.length))
  return minter !== null && minter === originFromUrl(opener.url)
}

/** Whether an ordinary website this page opens is held in the page's own session (`./held-route.ts`). */
function holdsWhatItOpens (opener: PopupOpener): boolean {
  return opener.route !== undefined || isTemporaryRoutePartition(opener.partition)
}

/** `targetPartition` is the session a tab opened at `details.url` would get
 * on its own. A popup Chromium creates always shares its opener's. `isApp`
 * answers whether `details.url`'s origin holds a grant or is cache-served
 * (ADR-0044/ADR-0045's own gap) -- DESIGN.md. */
export function routePopup (
  details: Pick<HandlerDetails, 'url' | 'features' | 'disposition'>,
  opener: PopupOpener,
  targetPartition: string | undefined,
  isApp: (url: string) => boolean
): PopupRoute {
  // A blob: URL resolves only in the storage partition that minted it, so
  // a fresh tab in any session would load nothing.
  if (details.url.startsWith('blob:')) return blobMintedByOpener(details.url, opener) ? 'adopt' : 'new-tab'
  // Chromium cannot load a protocol's address itself; only a new tab turns it into the URL serving it.
  if (ADDRESSES.servedUrl(details.url) !== undefined) return 'new-tab'
  // Chromium has cut the opener link itself, so where the open stays in the opener's session it keeps the load too, which
  // the address then receives as the page's own (cookies, Fetch Metadata) and not as one the person typed.
  if (seversOpener(details.features)) {
    const staysHeld = targetPartition === undefined && holdsWhatItOpens(opener) && originFromUrl(details.url) !== null
    return targetPartition === opener.partition || staysHeld ? 'adopt' : 'new-tab'
  }
  // A granted or cache-served origin popped open from a DIFFERENT origin
  // keeps no opener link, whatever session the two happen to share --
  // a grant alone puts no app in its own partition (ADR-0044), so
  // `targetPartition === opener.partition` below cannot be trusted to
  // catch this case (both are commonly undefined at
  // once: the app's own default-session partition and an ordinary site's).
  // A same-origin popup (an app opening one to itself) is unaffected, unless the opener is a website's page that was open when
  // the origin became an app: it shares its origin with the popup, and would script it and use its grants.
  const targetOrigin = originFromUrl(details.url)
  if (targetOrigin !== null && (targetOrigin !== originFromUrl(opener.url) || opener.websitePageOfApp === true) && isApp(details.url)) return 'new-tab'
  if (targetPartition === opener.partition) return 'adopt'
  // An isolated app's pinned bundle is served only in its own session.
  // Adopted anywhere else, its origin would run whatever the network sends,
  // with its grants.
  if (targetPartition !== undefined) return 'new-tab'
  // An opener whose session would send the address less tunnelled than the shared one (a direct profile with the address on the
  // tunnel, say) never has the popup's first request: it opens as a tab or a window of its own, where it loads in the right session.
  // A blank popup holds no address yet, and moves when it navigates.
  if (opener.partition !== undefined && details.url !== 'about:blank' && !sessionRoutesLike(opener.partition, details.url)) return 'new-tab'
  // Out onto the open web: only a page that asked for a popup window, or a
  // blank one it will fill, is waiting on the opener link. A link or a plain
  // window.open(url) loads in the right session from its first request, and so
  // does a shift-click, which is a 'new-window' with no window features.
  return (details.disposition === 'new-window' && hasWindowFeatures(details)) || details.url === 'about:blank' ? 'adopt' : 'new-tab'
}

export interface PopupHost {
  atCapacity: () => boolean
  /** `active` false opens the tab behind the current one: a middle click or a plain ctrl+click.
   * `loadOptions` -- see `loadOptionsFor`'s own doc. Returns the tab's webContents -- see
   * `windowOpenHandler`'s no-guest branch, which adopts it rather than building its own
   * unpartitioned, unsanitized view. */
  openTab: (url: string, active: boolean, loadOptions?: LoadURLOptions) => WebContents | undefined
  /** `url` is what the popup was opened at, for anything the tab decides from it.
   * `active` -- see `openTab`'s own doc. */
  adoptPopup: (view: WebContentsView, partition: string | undefined, url: string, active: boolean) => void
  /** `url` opened directly in `partition`, which the caller has chosen: a blob: URL in the opener's own (`blobMintedByOpener`'s own doc -- the one case a blob: URL is safe to open at all), or a checked web address in a temporary routed session. `active`/`loadOptions` -- `openTab`'s own doc. */
  openBlobTab: (url: string, partition: string | undefined, active: boolean, loadOptions?: LoadURLOptions) => WebContents | undefined
  /** `url`, a local file, in a new tab of the local-files session. Absent: a local file is never opened from a page. */
  openLocalFile?: (url: string, active: boolean) => Promise<WebContents | undefined>
  /** `url` in a brand new window, as Chrome opens a shift-click -- undefined when the shell
   * cannot make one, so the caller opens a tab here instead. `loadOptions` -- see
   * `loadOptionsFor`'s own doc. */
  openWindow: (url: string, loadOptions?: LoadURLOptions) => WebContents | undefined
  /** Chromium's own webContents for a shift-click (`view`, already in `partition`), made the only tab of a brand new
   * window: what `openWindow` is for an open that carries a guest. `url` -- `adoptPopup`'s own doc. Absent in a test
   * with no such window: the guest is adopted as a tab here. */
  adoptWindow?: (view: WebContentsView, partition: string | undefined, url: string) => void
  /** The session a tab opened at `url` would get. */
  partitionFor: (url: string) => string | undefined
  /** The webPreferences a tab opened at `url` would get, without a
   * partition: Chromium puts a popup in its opener's session regardless. */
  webPreferencesFor: (url: string) => WebPreferences
  /** Whether `url`'s origin holds a grant or is cache-served -- `routePopup`'s own `isApp`. */
  isApp: (url: string) => boolean
  /** The `.eth` address a gateway address opens as, or undefined: such an open is a new tab or window, which maps it before choosing a session, and never a popup that loads the gateway address in its opener's. Absent in a test with no gateway. */
  gatewayTarget?: (url: string) => string | undefined
  /** A registered app's page opening a window of its own (./page-window/gate.ts); undefined: an ordinary popup. */
  appWindow?: (request: GateRequest) => WindowOpenHandlerResponse | undefined
  /** True when the pop-up blocker refuses this open (site-settings/popup-blocker.ts). Absent in a test with no blocker: nothing is refused. */
  popupBlocked?: (details: HandlerDetails, opener: PopupOpener) => boolean
  /** Asks the person whether `url`, an address another program on the computer handles, may be handed to it: what a click on a link to it does. `byPerson` says the person's own press led to the open, which is spent by now; `referrer` is the one the engine sends with the open, which names the frame that made it. Absent in a test with no gate: such an open does nothing. */
  openExternal?: (url: string, byPerson: boolean, referrer: string) => void
  /** Takes an `orvint:` link the page opened (`../sessions/gui-links.ts`): the door decides, by the person's own press, whether the page of a package opens. `ownPage` is `ownPageOnly`'s answer, as a window open does not say which frame made it. Absent in a test with no door: such an open does nothing. */
  openGuiLink?: (url: string, ownPage: boolean) => void
  /** What opening `url` from a routed app's page asks the person, or undefined when nothing: the page is not a routed app's, or the address stays inside its sessions (route/leave-decision.ts). Absent in a test with no routes. */
  leaveFor?: (url: string, from: PopupOpener) => Leave | undefined
  /** Asks that question for the opener's tab and makes ready what the answer needs. Absent: such an open is cancelled. */
  chooseLeave?: (leave: Leave) => Promise<LeaveChoice>
  /** True when the person's own click or key press in the opener's tab, recent and unspent, is what led to this open: such an open is theirs, and no page budget counts it. A read, asked before `popupBlocked` spends the input. Absent in a test with no input: every open is the page's. */
  personInput?: () => boolean
  /** The open that input led to is made: the next one is the page's unless the person gives new input. */
  spendInput?: () => void
  /** True when no frame of the opener's page is of another site, so the person's press can only have been made in the page whose script opened the window. A link to a program of the computer skips its question only then. Absent in a test: it never does. */
  ownPageOnly?: () => boolean
}

/** The webContents Chromium already built for the open, if any -- present in the `options`
 * `createWindow` receives, though its type omits the field entirely. Measured against Electron
 * 44.7: a modifier-key open (middle click, ctrl+click, shift+click, ctrl+shift+click, on any link
 * regardless of `target`) never carries one, whatever its disposition; only a renderer-driven
 * open a script holds a `Window` handle to -- window.open(), or a plain click on target=_blank --
 * does. From 44.9 every link open carries one, built in the opener's session, and the handler
 * adopts it where it used to open its own tab or window. */
function guestOf (options: object): WebContents | undefined {
  return (options as { webContents?: WebContents }).webContents
}

/** What a no-guest open's own `loadURL` needs to reproduce what Electron's DEFAULT (guest-adopting)
 * path would have sent on its own -- measured against Electron 44: `details.postBody`/`referrer`
 * are populated for a modifier-click submit of a `method=post` form exactly as for an ordinary
 * click, but createTab's own `loadURL(target)` call otherwise carries neither, silently turning a
 * POST into a GET with no referrer. `undefined` when there is nothing to carry (an ordinary link,
 * no referrer to report), so a caller can omit the argument entirely rather than pass `{}`. */
function loadOptionsFor (details: HandlerDetails): LoadURLOptions | undefined {
  const { referrer, postBody } = details
  // referrer?. : real Electron always sends one, but a hand-built HandlerDetails (a test, or a
  // caller that only typed the fields it uses) may not -- never worth a throw either way.
  if (postBody === undefined && (referrer?.url ?? '') === '') return undefined
  const options: LoadURLOptions = {}
  if (referrer?.url !== undefined && referrer.url !== '') options.httpReferrer = referrer
  // A body naming a file is never sent by the browser: this process would read the file, and the names come from the page's
  // process. Chromium checks them on a load of its own, which is what an adopted popup makes.
  if (postBody !== undefined && postBody.data.every((entry) => entry.type === 'rawData')) {
    options.postData = postBody.data
    options.extraHeaders = `content-type: ${postBody.contentType}${postBody.boundary !== undefined ? `; boundary=${postBody.boundary}` : ''}\n`
  }
  return Object.keys(options).length === 0 ? undefined : options
}

/** A `file:` target of any shape: even one `localFileKey` refuses is denied here, never handed to a tab. */
function isFileTarget (url: string): boolean {
  try {
    return new URL(url).protocol === 'file:'
  } catch {
    return false
  }
}

const MAX_NEW_WINDOWS_PER_MINUTE_PER_TAB = 5
const NEW_WINDOW_MIN_SPACING_MS = 1_000
/** A page that opens itself grows geometrically under a per-tab budget alone: each window it
 * opens is a brand new opener tab, with its own untouched budget (5, 25, 125, ...). This bounds
 * new-window opens across the whole process instead, whichever tab is asking -- generous enough
 * that ordinary multi-tab browsing never notices it, tight enough that self-replication does. */
export const MAX_NEW_WINDOWS_PER_MINUTE_PROCESS = 20
const MINUTE_MS = 60_000

interface Budget { allow: () => boolean, reset: () => void }

/** A rolling-minute count, capped at `max`, at most one accepted every `minSpacingMs` (0: no
 * spacing floor, only the cap). `reset()` exists for tests: nothing in this file calls it. */
function newBudget (max: number, minSpacingMs = 0): Budget {
  let openedAt: number[] = []
  return {
    allow: () => {
      const now = Date.now()
      openedAt = openedAt.filter((at) => now - at <= MINUTE_MS)
      if (openedAt.length >= max) return false
      if (minSpacingMs > 0 && openedAt.length > 0 && now - (openedAt[openedAt.length - 1] as number) < minSpacingMs) return false
      openedAt.push(now)
      return true
    },
    reset: () => { openedAt = [] }
  }
}

/** Every tab's own `windowOpenHandler` shares this one -- unlike `newWindowLimiter`'s per-opener
 * budget below, it is module-level, so it never resets per tab (closing the geometric-growth hole
 * its own doc describes). Exported only so a test can `reset()` it between cases. */
export const processWindowBudget: Budget = newBudget(MAX_NEW_WINDOWS_PER_MINUTE_PROCESS)

/** What pages may have open at once that the person did not open. A window holds `MAX_TABS` tabs and the
 * process opens `MAX_NEW_WINDOWS_PER_MINUTE_PROCESS` windows a minute, so a page that fills every window it
 * opens would hold the product of the two, each tab a renderer. All pages together hold at most one
 * window's worth instead, however many windows they fan out to; one origin holds at most as many as the
 * process opens windows in a minute, so one site cannot use all of it. It counts what is still open:
 * closing a tab frees its slot. */
export const MAX_PAGE_OPENED_TABS = MAX_TABS
export const MAX_PAGE_OPENED_TABS_PER_ORIGIN = MAX_NEW_WINDOWS_PER_MINUTE_PROCESS
const NO_ORIGIN = 'no-origin'

type HeldTab = Pick<WebContents, 'once'>

interface PageTabLedger {
  room: (origin: string) => boolean
  hold: (origin: string, tab: HeldTab | undefined) => void
  /** The tab's view was swapped for another web contents (it moved to another session, or went to sleep): the slot follows it. */
  moved: (old: HeldTab, next: HeldTab) => void
  refused: (origin: string) => void
  reset: () => void
}

/** The tabs and windows pages have opened by themselves and that are still open, in all and per opener
 * origin. A slot belongs to the tab, not to one web contents: a tab swaps its contents when it moves to
 * another session, and `moved` carries the slot across. A refused open leaves one line in the main log,
 * which a report carries, once per origin until any slot is freed: a flood cannot fill the log with it. */
function newPageTabLedger (): PageTabLedger {
  let total = 0
  let byOrigin = new Map<string, number>()
  let told = new Set<string>()
  let held = new WeakMap<HeldTab, string>()
  const release = (tab: HeldTab): void => {
    const origin = held.get(tab)
    if (origin === undefined) return
    held.delete(tab)
    total -= 1
    const left = (byOrigin.get(origin) ?? 1) - 1
    if (left > 0) byOrigin.set(origin, left)
    else byOrigin.delete(origin)
    told.clear()
  }
  const watch = (origin: string, tab: HeldTab): void => {
    held.set(tab, origin)
    tab.once('destroyed', () => { release(tab) })
  }
  return {
    room: (origin) => total < MAX_PAGE_OPENED_TABS && (byOrigin.get(origin) ?? 0) < MAX_PAGE_OPENED_TABS_PER_ORIGIN,
    hold: (origin, tab) => {
      if (tab === undefined) return
      total += 1
      byOrigin.set(origin, (byOrigin.get(origin) ?? 0) + 1)
      watch(origin, tab)
    },
    moved: (old, next) => {
      const origin = held.get(old)
      if (origin === undefined) return
      held.delete(old)
      watch(origin, next)
    },
    refused: (origin) => {
      if (told.has(origin)) return
      told.add(origin)
      console.warn(`[shell] refused a tab or window a page opened by itself: ${origin} holds ${String(byOrigin.get(origin) ?? 0)} of ${String(MAX_PAGE_OPENED_TABS_PER_ORIGIN)}, all pages ${String(total)} of ${String(MAX_PAGE_OPENED_TABS)}`)
    },
    reset: () => {
      total = 0
      byOrigin = new Map()
      told = new Set()
      held = new WeakMap()
    }
  }
}

/** Every tab's `windowOpenHandler` shares this one, as it shares `processWindowBudget`. Exported only so a test can `reset()` it between cases. */
export const pageOpenedTabs: PageTabLedger = newPageTabLedger()

/** One opener tab's own new-window budget: `HandlerDetails` carries no per-open user-gesture
 * flag to check instead (absent from Electron 44's type), and a page's own synthetic, untrusted
 * `dispatchEvent` click still reaches `windowOpenHandler` with a real 'new-window' disposition
 * (measured) -- so nothing here stops a script from firing as many as it likes. `allow()` records
 * an accepted open and refuses one closer than a second to the last, or beyond five within a
 * rolling minute; a caller past either this or `processWindowBudget` falls back to an ordinary tab
 * instead of refusing the link outright. Closed over per `windowOpenHandler` call, so its state is
 * naturally scoped to one opener tab and gone once that tab's own handler is. */
function newWindowLimiter (): Budget {
  return newBudget(MAX_NEW_WINDOWS_PER_MINUTE_PER_TAB, NEW_WINDOW_MIN_SPACING_MS)
}

/** A popup that asked for a window of its own is adopted into the opener's session, which for a routed app is routed: it is not the open web the question is about. A featureless open (a shift-click) is no popup: it loads in the session its address would get on its own. */
function staysInOpenerSession (details: HandlerDetails, from: PopupOpener, host: PopupHost): boolean {
  return hasWindowFeatures(details) && !seversOpener(details.features) && host.gatewayTarget?.(details.url) === undefined && routePopup(details, from, host.partitionFor(details.url), host.isApp) === 'adopt'
}

/** An ordinary website opened from a page that is in a temporary routed session, or held in a routed one, loads in that session, never in the shared one. */
function opensInHeldSession (url: string, from: PopupOpener, host: PopupHost): boolean {
  return holdsWhatItOpens(from) && host.gatewayTarget?.(url) === undefined && host.partitionFor(url) === undefined && originFromUrl(url) !== null
}

/** A web address opened in a routed session: normalised as a typed one is, and nothing but an http(s) address, which is all a proxy can carry. */
function openInTemporary (host: PopupHost, url: string, partition: string | undefined, active: boolean, loadOptions: LoadURLOptions | undefined): WebContents | undefined {
  const target = sanitizeDirectUrl(url)
  return target === null || originFromUrl(target) === null ? undefined : host.openBlobTab(target, partition, active, loadOptions)
}

export function windowOpenHandler (
  host: PopupHost,
  opener: () => PopupOpener
): (details: HandlerDetails) => WindowOpenHandlerResponse {
  const limiter = newWindowLimiter()
  // No spacing: a window asked for waits its turn in a line, so two opens in a row are not one too many.
  const asked = newBudget(MAX_NEW_WINDOWS_PER_MINUTE_PER_TAB)
  return (details) => {
    if (host.atCapacity()) return { action: 'deny' }
    // Ahead of the blocker, which would count the link as a pop-up and spend the press the door reads: the link opens no window of its own, whatever it says.
    if (isOrvintLink(details.url)) {
      host.openGuiLink?.(details.url, host.ownPageOnly?.() === true)
      return { action: 'deny' }
    }
    const from = opener()
    const byPerson = host.personInput?.() === true
    if (host.popupBlocked?.(details, from) === true) return { action: 'deny' }
    if (byPerson) host.spendInput?.()
    // A link a program or an app takes (a mail address, a file-sharing link) has no page to load: a tab would stay blank and nothing would ask the person, as a click on a link to it does.
    if (readableScheme(details.url) !== null) {
      host.openExternal?.(details.url, byPerson && host.ownPageOnly?.() === true, details.referrer?.url ?? '')
      return { action: 'deny' }
    }
    // Every browser opens a middle click or a plain ctrl+click behind the current tab.
    const active = details.disposition !== 'background-tab'
    if (isFileTarget(details.url)) {
      // Only a page that is itself a local file may open another, and it never gets a window to script
      // (a sibling is its own origin), so it is never adopted. A web frame inside a local page cannot
      // reach here: Chromium refuses its `file:` target before any handler runs.
      if (localFileKey(details.url) !== null && localFileKey(from.url) !== null) void host.openLocalFile?.(details.url, active).catch((error: unknown) => { console.error('[shell] opening a local file from a popup failed:', error) })
      return { action: 'deny' }
    }
    // An open the person made is theirs and never counted; any other is the page's, and is refused (as an open
    // the blocker refused is) once pages hold their share of what is open.
    const origin = originFromUrl(from.url) ?? NO_ORIGIN
    const counted = !byPerson
    if (counted && !pageOpenedTabs.room(origin)) {
      pageOpenedTabs.refused(origin)
      return { action: 'deny' }
    }
    const held = <T extends WebContents | undefined>(tab: T): T => {
      if (counted) pageOpenedTabs.hold(origin, tab)
      return tab
    }
    const loadOptions = loadOptionsFor(details)
    // The browser loads the address in place of the page, whose load it stays in what cookies it takes.
    const forPage = <T extends WebContents | undefined>(tab: T): T => {
      if (tab !== undefined) loadForPage(tab, from.url, details.url)
      return tab
    }
    // As a new tab or window: a burst is bounded per tab and per process, and a window falls back to a tab.
    // `own`: the person answered the question that led here, so the tab is theirs.
    const openOutside = (own = false): void => {
      const canOpenWindow = details.disposition === 'new-window' && limiter.allow() && processWindowBudget.allow()
      const opened = forPage((canOpenWindow ? host.openWindow(details.url, loadOptions) : undefined) ?? host.openTab(details.url, active, loadOptions))
      if (!own) held(opened)
    }
    const leave = host.leaveFor?.(details.url, from)
    if (leave !== undefined && !staysInOpenerSession(details, from, host)) {
      // Electron wants the answer to this call now and the person has not given theirs: the open is refused here (so `window.open` returns null) and made, if allowed, after the question.
      void host.chooseLeave?.(leave).then((choice) => {
        if (choice.kind === 'website') forPage(openInTemporary(host, details.url, choice.partition, active, loadOptions))
        else if (choice.kind !== 'cancel') openOutside(true)
      }).catch((error: unknown) => { console.error('[route] opening a window from a routed app failed:', error) })
      return { action: 'deny' }
    }
    const windowed = host.appWindow?.({
      details,
      from,
      loadOptions,
      fits: (url) => staysInOpenerSession({ ...details, url }, from, host),
      webPreferences: host.webPreferencesFor(details.url),
      limit: () => asked.allow() && processWindowBudget.allow(),
      tabOpened: (page) => { held(page) }
    })
    if (windowed !== undefined) return windowed
    if (host.gatewayTarget?.(details.url) !== undefined || routePopup(details, from, host.partitionFor(details.url), host.isApp) === 'new-tab') {
      // routePopup's 'new-tab' returns before disposition is ever weighed (a builtin address, a
      // cross-origin app target, an opener-severing feature), and a shift-click, a 'new-window' with
      // no features, is one across sessions -- but it still reaches here with the same
      // 'new-window' disposition it gets everywhere else (measured against
      // Electron 44: a plain click or window.open() with no sizing features never produces it,
      // only a real sized popup or a genuine shift-click do), so it still deserves a window, not a
      // tab, through the same rate-limited path.
      if (opensInHeldSession(details.url, from, host)) held(forPage(openInTemporary(host, details.url, from.partition, active, loadOptions)))
      else openOutside()
      return { action: 'deny' }
    }
    return {
      action: 'allow',
      // A tab outlives the tab that opened it, as it does in every browser.
      outlivesOpener: true,
      overrideBrowserWindowOptions: { webPreferences: host.webPreferencesFor(details.url) },
      createWindow: (options) => {
        const guest = guestOf(options)
        // No guest (guestOf's own doc): there is nothing of Chromium's to adopt, so `routePopup`'s
        // 'adopt' above means only "this URL's own partition equals the opener's", never "skip the
        // ordinary tab pipeline" -- this always routes through it exactly as any other tab open
        // does, recomputing the correct partition from the URL itself (partitionForTarget) and
        // applying sanitizeDirectUrl. Building a view here directly, with `options.webPreferences`
        // (no partition -- webPreferencesFor's own doc says why: Chromium fixes a REAL guest's
        // partition to its opener's at creation), would land it in session.defaultSession instead,
        // loading the opener's own origin from the network with its app-tab flag still set --
        // network-served code would then run with whatever grants the broker keys to that origin,
        // since it checks only the sender frame's origin (T6/T18/T21). A shift-click's new-window
        // open (disposition 'new-window') already goes through the same safe pipeline via openWindow.
        if (guest === undefined) {
          // A same-origin blob: (blobMintedByOpener's own doc) is the one URL a no-guest open can
          // safely put anywhere at all, and only in the opener's own partition -- checked ahead of
          // the shift-click/new-window branch below, since a blob: URL has no safe "new window" of
          // its own either; it only ever means "a tab in the session that minted it".
          if (blobMintedByOpener(details.url, from)) {
            const opened = held(host.openBlobTab(details.url, from.partition, active, loadOptions))
            if (opened !== undefined) return opened
          } else if (opensInHeldSession(details.url, from, host)) {
            const opened = held(forPage(openInTemporary(host, details.url, from.partition, active, loadOptions)))
            if (opened !== undefined) return opened
          } else if (details.disposition === 'new-window' && limiter.allow() && processWindowBudget.allow()) {
            const opened = held(forPage(host.openWindow(details.url, loadOptions)))
            if (opened !== undefined) return opened
          }
          const opened = held(forPage(host.openTab(details.url, active, loadOptions)))
          if (opened !== undefined) return opened
          // Never reached in practice (atCapacity() was already false at this handler's own
          // entry, synchronously before Electron ever calls this callback) -- kept because
          // createWindow's contract still requires returning SOME real WebContents. Blank and
          // unpartitioned, but never loaded: it touches no network and holds no grants either way.
          return new WebContentsView({}).webContents
        }
        // webPreferences again, not only webContents: adopting without them
        // drops the preload, measured against Electron 44, and the popup
        // then has no orivon surface at all.
        const webPreferences = options.webPreferences !== undefined ? { webPreferences: options.webPreferences } : {}
        const view = new WebContentsView({ webContents: guest, ...webPreferences })
        noteOpenedByPage(view.webContents)
        noteStarter(view.webContents, from.url)
        // A link opened into a window (a shift-click) carries no window features, as a page's own popup does:
        // it gets a window of its own, within the same bounds as one opened without a guest.
        if (details.disposition === 'new-window' && (!hasWindowFeatures(details) || seversOpener(details.features)) && host.adoptWindow !== undefined && limiter.allow() && processWindowBudget.allow()) {
          host.adoptWindow(view, from.partition, details.url)
        } else {
          host.adoptPopup(view, from.partition, details.url, active)
        }
        return held(view.webContents)
      }
    }
  }
}
