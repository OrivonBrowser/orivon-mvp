// The screen over a tab whose protocol page is loading: a title, the address and a line of detail, drawn over the whole
// page area. The tab's watcher asks for it with the address; this wording comes from the protocol's descriptor. A first
// visit to an app (../app-setup/) asks with its own words instead, for an address no protocol has a screen for.
import { ADDRESSES } from '../../protocols/address.js'
import type { LoadSteps } from '../../protocols/resolution/progress.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { LOAD_ROUTES } from '../verifier/load-steps-check.js'
import { requestPartition } from '../verifier/partition.js'
import { onNameSchemeChange } from '../verifier/name-scheme-events.js'
import { onNodeStartingChange, startingNetworkOf } from '../verifier/node-signals.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { slotClosed } from '../overlays/tab-slots.js'
import { ADDRESS_LIMIT } from '../sad-tab/sad-tab-text.js'
import { onLoadProgress, recordPageShown } from './load-progress-store.js'
import { LOADING_SCREEN_OVERLAY } from './loading-screen-watch.js'
import { closingForReadyPage } from './page-ready.js'
import { stepsForScreen } from './screen-steps.js'

export interface LoadingScreenView {
  readonly title: string
  /** Empty when the protocol gives none. */
  readonly detail: string
  /** The address as the person reads it (`ipfs://<name>/`), cut to ADDRESS_LIMIT. */
  readonly address: string
  /** Something is still moving: the page draws its slim bar. False once a sheet explains why nothing will. */
  readonly busy: boolean
  /** What the verifier host has said of the load so far, when it has said anything: the page draws the stages and the step from it. */
  readonly steps?: LoadSteps
  /** The integration whose words these are, for a scheme an integration serves: the page says "by <name>" until the host has said how the load goes. */
  readonly by?: string
}

/** Words a caller brings for an address no protocol words a screen for. */
interface SetupText { readonly title: string, readonly detail: string, readonly busy: boolean }

const TEXT_TITLE_LIMIT = 160
const TEXT_DETAIL_LIMIT = 300

/** The longest address taken from the payload: a page can navigate to a URL of any length. */
const URL_LIMIT = 4096

function asText (value: unknown): SetupText | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const { title, detail, busy } = value as { title?: unknown, detail?: unknown, busy?: unknown }
  if (Object.keys(value).length !== 3 || typeof title !== 'string' || typeof detail !== 'string' || typeof busy !== 'boolean') return undefined
  return title.length <= TEXT_TITLE_LIMIT && detail.length <= TEXT_DETAIL_LIMIT ? { title, detail, busy } : undefined
}

const ASK_KEYS: ReadonlySet<string> = new Set(['url', 'text', 'startedAt', 'route'])

/**
 * `{ url }`, worded by the protocol; or `{ url, text }`, worded by the caller. A tab's navigation adds `startedAt`, the time it began (the
 * load the screen follows is the one that started with it), and `route`, how the tab's requests leave (the load is told under it; absent: direct).
 * Anything else is refused whole.
 */
function asAsk (payload: unknown): { url: string, text: SetupText | undefined, startedAt: number | undefined, route: FetchRoute } | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  if (!Object.keys(payload).every((key) => ASK_KEYS.has(key))) return undefined
  const { url, text, startedAt, route } = payload as { url?: unknown, text?: unknown, startedAt?: unknown, route?: unknown }
  if (typeof url !== 'string' || url.length > URL_LIMIT) return undefined
  if (Object.hasOwn(payload, 'startedAt') && !(typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt >= 0)) return undefined
  if (Object.hasOwn(payload, 'route') && !LOAD_ROUTES.has(route)) return undefined
  const since = typeof startedAt === 'number' ? startedAt : undefined
  const via = route === undefined ? 'direct' : route as FetchRoute
  if (!Object.hasOwn(payload, 'text')) return { url, text: undefined, startedAt: since, route: via }
  const words = asText(text)
  return words === undefined ? undefined : { url, text: words, startedAt: since, route: via }
}

type Ask = NonNullable<ReturnType<typeof asAsk>>

/** How long after a cover closes the tab's next cover for the same site and route starts from the steps it drew. Beside the host's REDIRECT_FOLLOWED_WITHIN_MS, the other short wait that bridges two requests of one visit. */
export const REOPENED_WITHIN_MS = 5_000

/** Steps a new cover starts from, and the load they came from (`from`, when it began). */
interface Kept { readonly steps: LoadSteps | undefined, readonly told: LoadSteps | undefined, readonly from: number | undefined }

/** What a tab's cover drew, until `forget` fires. `parked`: words replaced the cover while it was up, so `forget` is unset until the words go. */
interface Closed { readonly ask: Ask, readonly steps: LoadSteps, readonly from: number | undefined, readonly parked: boolean, readonly forget: ReturnType<typeof setTimeout> | undefined }

function connectingToNode (shown: string): string | undefined {
  const network = startingNetworkOf(shown.slice(0, shown.indexOf(':') + 1))
  return network === undefined ? undefined : `Orivon is connecting to ${network} to fetch this site.`
}

/** What the screen says for `ask` now, or undefined when no protocol words a screen for its address. */
function viewOf (ask: Ask): LoadingScreenView | undefined {
  const screen = ask.text ?? ADDRESSES.loadingScreenFor(ask.url)
  if (screen === undefined) return undefined
  const by = 'by' in screen ? screen.by : undefined
  const shown = ADDRESSES.displayUrl(ask.url)
  const connecting = ask.text === undefined ? connectingToNode(shown) : undefined
  return { title: screen.title, detail: connecting ?? screen.detail ?? '', address: shown.slice(0, ADDRESS_LIMIT), busy: ask.text?.busy ?? true, ...(by === undefined ? {} : { by }) }
}

/** The load the verifier host reports for `url`: the request's host and the partition the shell stamps on a main-frame request to it (it is told under the route of the ask as well). */
function loadOf (url: string): { host: string, partition: string } | undefined {
  try {
    const partition = requestPartition({ url, resourceType: 'mainFrame', topUrl: undefined })
    return partition === undefined ? undefined : { host: new URL(url).hostname, partition }
  } catch {
    return undefined
  }
}

/**
 * Whether the screen shows `steps`, given the navigation it covers and the load it showed last. A load that began with the navigation is its own. One still going is
 * the one the document is served from, however early it began (a reload joins the load the first navigation started). One the screen already follows is followed to the end it
 * reaches by serving the page; a load that failed was cut short by the navigation that replaced it. A load that ended before the navigation, a kept mount's earlier visit, is not this navigation's.
 */
function followsLoad (steps: LoadSteps, since: { readonly cutoff: number | undefined, readonly from: number | undefined }): boolean {
  return since.cutoff === undefined || steps.startedAt >= since.cutoff || steps.ended === undefined || (steps.ended === 'loaded' && steps.startedAt === since.from)
}

/** The site an ask shows, as the person reads its address: the scheme and the name, or the bare name, not the path. The endpoint a typed address leaves from and the origin it redirects to read the same. */
function siteOf (ask: Ask): string | undefined {
  return ADDRESSES.shownSite(ask.url)
}

export const loadingScreenOverlay: OverlayDef = {
  name: LOADING_SCREEN_OVERLAY,
  placement: { kind: 'pane' },
  surface: 'page',
  // It never takes the keyboard from the address bar or the page it covers.
  focus: 'never',
  layer: 'cover',
  closeOn: { blur: false, tabSwitch: true, navigation: false, layout: false },
  keep: 'warm',
  attach: ({ window, close, send }: OverlayWindow): OverlayHandler => {
    /** What is on screen, so a scheme learned while it shows can word it again. */
    let shown: Ask | undefined
    let stopListening: (() => void) | undefined
    /** The load whose steps the screen follows: `cutoff`, when the navigation it covers began; `from`, when the load the last steps came from began; `loaded`, whether they say it ended well. */
    let following: { key: string, load: { host: string, partition: string, route: FetchRoute }, cutoff: number | undefined, from: number | undefined, loaded: boolean, stop: () => void } | undefined
    /** The last steps of that load as the screen words them, and the last the page was given. */
    let latest: LoadSteps | undefined
    let given: LoadSteps | undefined
    /** The tab the cover on screen covers: the one in front when it was shown, since a close does not say which tab's cover it ends. */
    let covering: string | undefined
    /** Per tab, what its last cover drew, for REOPENED_WITHIN_MS after the cover closed. */
    const closedCovers = new Map<string, Closed>()
    const unfollow = (): void => {
      following?.stop()
      following = undefined
      latest = undefined
      given = undefined
    }
    /**
     * Follows the load of `ask`'s address: the same one keeps its subscription and the steps it was given, and a newer navigation to it (a reload) only moves the cutoff.
     * Another host of the same site on the same route (the endpoint a typed address leaves from, then the origin it redirects to) moves the subscription and keeps the steps;
     * another site or route moves to its own load, plain. Words a caller brought have no load to follow.
     * A cover shown anew starts from `reopened` when its tab's last cover closed a moment ago over the same site and route.
     * The store may tell what it holds before `onLoadProgress` returns or a moment after; either way it reaches the page after the show that opened the screen, not before it:
     * a page that is warm already would take an earlier report for the previous load's and start over.
     */
    const follow = (ask: Ask, before: Ask | undefined, reopened: Kept | undefined): void => {
      const load = ask.text === undefined ? loadOf(ask.url) : undefined
      const key = load === undefined ? undefined : `${load.host} ${load.partition} ${ask.route}`
      if (key !== undefined && key === following?.key) {
        following.cutoff = ask.startedAt
        return
      }
      const site = siteOf(ask)
      const kept: Kept | undefined = before !== undefined && before.text === undefined && ask.text === undefined && before.route === ask.route && site !== undefined && site === siteOf(before)
        ? { steps: latest, told: given, from: following?.from }
        : reopened
      unfollow()
      if (load === undefined || key === undefined) return
      let current = true
      let afterShow = false
      const mine = { key, load: { host: load.host, partition: load.partition, route: ask.route }, cutoff: ask.startedAt, from: kept?.from, loaded: kept?.steps?.ended === 'loaded', stop: (): void => {} }
      const unsubscribe = onLoadProgress(load.host, load.partition, ask.route, (steps) => {
        if (!current || !followsLoad(steps, mine)) return
        mine.from = steps.startedAt
        mine.loaded = steps.ended === 'loaded'
        latest = stepsForScreen(steps)
        if (!afterShow) return
        given = latest
        send({ type: 'steps', steps: latest })
      })
      const turn = setTimeout(() => {
        afterShow = true
        if (current && latest !== undefined && latest !== given) {
          given = latest
          send({ type: 'steps', steps: latest })
        }
      }, 0)
      mine.stop = () => { current = false; clearTimeout(turn); unsubscribe() }
      following = mine
      latest = kept?.steps
      given = kept?.told
    }
    /** The steps the tab's last cover drew, when `ask` is for the same site and route and that cover closed within REOPENED_WITHIN_MS, or words replaced it and are up still. A cover with words takes none and leaves them; any other ask uses them up. */
    const reopenedFor = (ask: Ask): Kept | undefined => {
      const tab = covering
      const entry = ask.text === undefined && tab !== undefined ? closedCovers.get(tab) : undefined
      if (tab === undefined || entry === undefined) return undefined
      clearTimeout(entry.forget)
      closedCovers.delete(tab)
      const site = siteOf(ask)
      return entry.ask.route === ask.route && site !== undefined && site === siteOf(entry.ask) ? { steps: entry.steps, told: undefined, from: entry.from } : undefined
    }
    const forgetLater = (tab: string): ReturnType<typeof setTimeout> => {
      const forget = setTimeout(() => { closedCovers.delete(tab) }, REOPENED_WITHIN_MS)
      forget.unref()
      return forget
    }
    /** Files `entry` under `tab`, one each, forgotten REOPENED_WITHIN_MS from now unless it is parked. */
    const keep = (tab: string, entry: Omit<Closed, 'forget'>): void => {
      clearTimeout(closedCovers.get(tab)?.forget)
      closedCovers.set(tab, { ...entry, forget: entry.parked ? undefined : forgetLater(tab) })
    }
    /** Keeps what the cover drew for its tab until the window passes. A cover that drew no steps, or showed words, keeps nothing. */
    const keepForReopening = (): void => {
      if (covering === undefined || shown === undefined || shown.text !== undefined || latest === undefined) return
      keep(covering, { ask: shown, steps: latest, from: following?.from, parked: false })
    }
    /**
     * Words are about to cover the tab, replacing `before` still up. If `before` drew steps they are parked under `covered`, the tab it covered, with no clock: words can stay up as long as a
     * person takes to answer, and nothing waits on them. Steps parked earlier and set to be forgotten when the words went are held again now that words are up again.
     */
    const parkUnderWords = (before: Ask | undefined, covered: string | undefined): void => {
      const held = covering === undefined ? undefined : closedCovers.get(covering)
      if (covering !== undefined && held?.parked === true) keep(covering, held)
      if (before === undefined || before.text !== undefined || covered === undefined || latest === undefined) return
      keep(covered, { ask: before, steps: latest, from: following?.from, parked: true })
    }
    /** No cover is up: every parked entry now waits out the window. */
    const startParkedWindows = (): void => {
      for (const [tab, entry] of closedCovers) if (entry.forget === undefined) closedCovers.set(tab, { ...entry, forget: forgetLater(tab) })
    }
    const forgetClosedCovers = (): void => {
      for (const entry of closedCovers.values()) clearTimeout(entry.forget)
      closedCovers.clear()
    }
    /** The cover closed because the page's document was ready: a report is told when, for the load the cover followed if it ended well. */
    const tellPageShown = (): void => {
      if (following?.loaded !== true || following.from === undefined || !closingForReadyPage(window, covering)) return
      recordPageShown(following.load.host, following.load.partition, following.load.route, following.from)
    }
    const stop = (): void => {
      shown = undefined
      covering = undefined
      stopListening?.()
      stopListening = undefined
      unfollow()
      startParkedWindows()
    }
    return {
      show: (payload): LoadingScreenView | undefined => {
        const ask = asAsk(payload)
        const view = ask === undefined ? undefined : viewOf(ask)
        if (ask === undefined || view === undefined) { stop(); close(); return undefined }
        const before = shown
        const covered = covering
        shown = ask
        covering = window.tabs.getState().activeTabId ?? undefined
        if (ask.text !== undefined) parkUnderWords(before, covered)
        if (stopListening === undefined) {
          const reword = (): void => {
            const again = shown === undefined ? undefined : viewOf(shown)
            if (again !== undefined) send({ type: 'view', view: again })
          }
          const unsubscribe = [onNameSchemeChange(reword), onNodeStartingChange(reword)]
          stopListening = () => { for (const stopOne of unsubscribe) stopOne() }
        }
        follow(ask, before, reopenedFor(ask))
        given = latest
        return latest === undefined ? view : { ...view, steps: latest }
      },
      request: () => undefined,
      closed: (reason) => {
        // The view is kept, hidden, for the next cover: its page must not go on counting for nobody.
        send({ type: 'stop' })
        tellPageShown()
        keepForReopening()
        stop()
        slotClosed(window, LOADING_SCREEN_OVERLAY, reason)
      },
      disposed: () => { forgetClosedCovers(); stop() }
    }
  }
}
