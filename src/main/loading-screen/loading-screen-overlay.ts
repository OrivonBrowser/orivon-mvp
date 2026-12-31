// The screen over a tab whose protocol page is loading: a title, the address and a line of detail, drawn over the whole
// page area. The tab's watcher asks for it with the address; this wording comes from the protocol's descriptor. A first
// visit to an app (../app-setup/) asks with its own words instead, for an address no protocol has a screen for.
import { ADDRESSES } from '../../protocols/address.js'
import { NAME_FORMS } from '../../protocols/name-forms.js'
import type { LoadSteps } from '../../protocols/resolution/progress.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { LOAD_ROUTES } from '../verifier/load-steps-check.js'
import { requestPartition } from '../verifier/partition.js'
import { onNameSchemeChange } from '../verifier/name-scheme-events.js'
import { onNodeStartingChange, startingNetworkOf } from '../verifier/node-signals.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { hasAsk, slotClosed } from '../overlays/tab-slots.js'
import { ADDRESS_LIMIT } from '../sad-tab/sad-tab-text.js'
import { onLoadProgress, recordPageShown } from './load-progress-store.js'
import { LOADING_SCREEN_OVERLAY } from './loading-screen-watch.js'
import { pageActivities } from './page-activity.js'
import { closingForReadyPage } from './page-ready.js'
import { isRunningCode, stepsForScreen } from './screen-steps.js'

export interface LoadingScreenView {
  readonly title: string
  /** Empty when the protocol gives none. */
  readonly detail: string
  /** The address as the person reads it (`ipfs://<name>/`), cut to ADDRESS_LIMIT. */
  readonly address: string
  /** Something is still moving: the page draws its slim bar. False once a sheet explains why nothing will. */
  readonly busy: boolean
  /** What is happening now, which the page draws the stages and the step from; absent only when a caller brought its own words. */
  readonly steps?: LoadSteps
  /** The integration whose words these are, for a scheme an integration serves. */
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

const ASK_KEYS: ReadonlySet<string> = new Set(['url', 'text', 'startedAt', 'route', 'page'])

/**
 * `{ url }`, worded by the protocol; or `{ url, text }`, worded by the caller. A tab's navigation adds `startedAt`, the time it began (the
 * load the screen follows is the one that started with it), `route`, how the tab's requests leave (the load is told under it; absent: direct), and `page`, the id of the
 * tab's web contents, whose requests the screen tells of (`page-activity.ts`).
 * Anything else is refused whole.
 */
function asAsk (payload: unknown): { url: string, text: SetupText | undefined, startedAt: number | undefined, route: FetchRoute, page: number | undefined } | undefined {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return undefined
  if (!Object.keys(payload).every((key) => ASK_KEYS.has(key))) return undefined
  const { url, text, startedAt, route, page } = payload as { url?: unknown, text?: unknown, startedAt?: unknown, route?: unknown, page?: unknown }
  if (typeof url !== 'string' || url.length > URL_LIMIT) return undefined
  if (Object.hasOwn(payload, 'startedAt') && !(typeof startedAt === 'number' && Number.isFinite(startedAt) && startedAt >= 0)) return undefined
  if (Object.hasOwn(payload, 'route') && !LOAD_ROUTES.has(route)) return undefined
  if (Object.hasOwn(payload, 'page') && !(Number.isSafeInteger(page) && (page as number) >= 0)) return undefined
  const since = typeof startedAt === 'number' ? startedAt : undefined
  const via = route === undefined ? 'direct' : route as FetchRoute
  if (!Object.hasOwn(payload, 'text')) return { url, text: undefined, startedAt: since, route: via, page: page as number | undefined }
  const words = asText(text)
  return words === undefined ? undefined : { url, text: words, startedAt: since, route: via, page: page as number | undefined }
}

type Ask = NonNullable<ReturnType<typeof asAsk>>

/** How long after a cover closes the tab's next cover for the same site and route starts from the steps it drew. Beside the host's REDIRECT_FOLLOWED_WITHIN_MS, the other short wait that bridges two requests of one visit. */
export const REOPENED_WITHIN_MS = 5_000

/** The least time between two reports to the page: a page asks for its files in a burst. */
const TELL_EVERY_MS = 100
/** How often the line is made again while the page's code runs and nothing is told of it. */
const RUNNING_EVERY_MS = 1_000

/** The host's steps a new cover starts from, and the load they came from (`from`, when it began). */
interface Kept { readonly steps: LoadSteps | undefined, readonly from: number | undefined }

/** What a tab's cover was told by the host, until `forget` fires. `parked`: words replaced the cover while it was up, so `forget` is unset until the words go. */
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

/** When the last step of `steps` ended, in epoch milliseconds. */
const endOf = ({ startedAt, steps }: LoadSteps): number => steps.reduce((latest, step) => Math.max(latest, startedAt + (step.endedMs ?? step.startedMs)), startedAt)

/**
 * Whether `steps` are of the load that serves the navigation that began at `cutoff`. A load that began with the navigation is its own. One still going is the one the document is served from,
 * however early it began (a reload joins the load the first navigation started), and so is one that began before and served the document after: a read of the shell's own that the document
 * joined. A load that was over before the navigation, a kept mount's earlier visit, is not; one that failed was cut short by the navigation that replaced it.
 */
function servesNavigation (steps: LoadSteps, cutoff: number | undefined): boolean {
  return cutoff === undefined || steps.startedAt >= cutoff || steps.ended === undefined || (steps.ended === 'loaded' && endOf(steps) >= cutoff)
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
    /** When it was shown: the clock of an ask that names no navigation. */
    let shownAt = 0
    let stopListening: (() => void) | undefined
    /** The load the screen follows: `cutoff`, when the navigation it covers began; `from`, when the load the last steps came from began; `own`, whether those steps are of this navigation's load; `loaded`, whether they say it ended well. */
    let following: { key: string, load: { host: string, partition: string, route: FetchRoute }, cutoff: number | undefined, from: number | undefined, own: boolean, loaded: boolean, stop: () => void } | undefined
    /** The last steps the host told of that load, and the last words of them the page was given. */
    let latest: LoadSteps | undefined
    let given = ''
    /** The page whose own requests the words come from, a report that waits its turn, and the clock of a page whose code runs. */
    let watching: { readonly page: number, readonly stop: () => void } | undefined
    let waiting: ReturnType<typeof setTimeout> | undefined
    let running: ReturnType<typeof setInterval> | undefined
    /** The tab the cover on screen covers: the one in front when it was shown, since a close does not say which tab's cover it ends. */
    let covering: string | undefined
    /** Per tab, what its last cover drew, for REOPENED_WITHIN_MS after the cover closed. */
    const closedCovers = new Map<string, Closed>()
    const unfollow = (): void => {
      following?.stop()
      following = undefined
      latest = undefined
    }
    const unwatch = (): void => {
      watching?.stop()
      watching = undefined
      clearTimeout(waiting)
      waiting = undefined
      clearInterval(running)
      running = undefined
    }
    /** What the page draws for `ask` now. */
    const wordsFor = (ask: Ask): LoadSteps => {
      const steps = stepsForScreen(latest, {
        own: following?.own === true,
        openedAt: ask.startedAt ?? shownAt,
        page: ask.page === undefined ? undefined : pageActivities.now(ask.page),
        connecting: connectingToNode(ADDRESSES.displayUrl(ask.url)),
        question: covering !== undefined && hasAsk(window, covering)
      })
      if (!isRunningCode(steps)) {
        clearInterval(running)
        running = undefined
      } else running ??= setInterval(tell, RUNNING_EVERY_MS)
      return { ...steps, steps: steps.steps.map((step) => ({ ...step, label: NAME_FORMS.inWords(step.label) })) }
    }
    /** Tells the page what is happening, when that changed. */
    const tell = (): void => {
      clearTimeout(waiting)
      waiting = undefined
      if (shown === undefined || shown.text !== undefined) return
      const steps = wordsFor(shown)
      const words = JSON.stringify(steps)
      if (words === given) return
      given = words
      send({ type: 'steps', steps })
    }
    /** Follows the requests of `ask`'s page, whatever serves them. */
    const watch = (ask: Ask): void => {
      const page = ask.text === undefined ? ask.page : undefined
      if (page !== undefined && page === watching?.page) return
      unwatch()
      if (page === undefined) return
      watching = { page, stop: pageActivities.onChange(page, () => { waiting ??= setTimeout(tell, TELL_EVERY_MS) }) }
    }
    /**
     * Follows the load of `ask`'s address: the same one keeps its subscription and the steps it was given, and a newer navigation to it (a reload) only moves the cutoff.
     * Another host of the same site on the same route (the endpoint a typed address leaves from, then the origin it redirects to) moves the subscription and keeps the steps;
     * another site or route moves to its own load, with none. Words a caller brought have no load to follow.
     * A cover shown anew starts from `reopened` when its tab's last cover closed a moment ago over the same site and route.
     * The store may tell what it holds before `onLoadProgress` returns or a moment after; either way it reaches the page after the show that opened the screen, not before it:
     * a page that is warm already would take an earlier report for the previous load's and start over.
     */
    const follow = (ask: Ask, before: Ask | undefined, reopened: Kept | undefined): void => {
      const load = ask.text === undefined ? loadOf(ask.url) : undefined
      const key = load === undefined ? undefined : `${load.host} ${load.partition} ${ask.route}`
      if (key !== undefined && key === following?.key) {
        // A load that is over served the navigation before: its steps stay drawn, and what the new one is doing is said after them.
        if (ask.startedAt !== following.cutoff && latest?.ended !== undefined) following.own = false
        following.cutoff = ask.startedAt
        return
      }
      const site = siteOf(ask)
      const kept: Kept | undefined = before !== undefined && before.text === undefined && ask.text === undefined && before.route === ask.route && site !== undefined && site === siteOf(before)
        ? { steps: latest, from: following?.from }
        : reopened
      unfollow()
      if (load === undefined || key === undefined) return
      let current = true
      let afterShow = false
      const mine = { key, load: { host: load.host, partition: load.partition, route: ask.route }, cutoff: ask.startedAt, from: kept?.from, own: false, loaded: kept?.steps?.ended === 'loaded', stop: (): void => {} }
      const unsubscribe = onLoadProgress(load.host, load.partition, ask.route, (steps) => {
        if (!current) return
        const own = servesNavigation(steps, mine.cutoff) || (mine.own && steps.ended === 'loaded' && steps.startedAt === mine.from)
        if (!own && !(steps.ended === 'loaded' && steps.startedAt === mine.from)) {
          // The load on screen was cut short by the navigation that replaced it: the step it was on is no longer going on.
          if (steps.startedAt === mine.from && latest?.ended === undefined) {
            latest = undefined
            mine.own = false
            if (afterShow) tell()
          }
          return
        }
        mine.from = steps.startedAt
        mine.own = own
        mine.loaded = steps.ended === 'loaded'
        latest = steps
        if (afterShow) tell()
      })
      const turn = setTimeout(() => {
        afterShow = true
        if (!current) return
        // Steps parked while they went on, of a load the store has forgotten since: nobody would ever end them.
        if (!mine.own && kept !== undefined && kept === reopened && latest?.ended === undefined) latest = undefined
        tell()
      }, 0)
      mine.stop = () => { current = false; clearTimeout(turn); unsubscribe() }
      following = mine
      latest = kept?.steps
    }
    /** The steps the tab's last cover drew, when `ask` is for the same site and route and that cover closed within REOPENED_WITHIN_MS, or words replaced it and are up still. A cover with words takes none and leaves them; any other ask uses them up. */
    const reopenedFor = (ask: Ask): Kept | undefined => {
      const tab = covering
      const entry = ask.text === undefined && tab !== undefined ? closedCovers.get(tab) : undefined
      if (tab === undefined || entry === undefined) return undefined
      clearTimeout(entry.forget)
      closedCovers.delete(tab)
      const site = siteOf(ask)
      return entry.ask.route === ask.route && site !== undefined && site === siteOf(entry.ask) ? { steps: entry.steps, from: entry.from } : undefined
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
      if (following?.loaded !== true || !following.own || following.from === undefined || !closingForReadyPage(window, covering)) return
      recordPageShown(following.load.host, following.load.partition, following.load.route, following.from)
    }
    const stop = (): void => {
      shown = undefined
      covering = undefined
      stopListening?.()
      stopListening = undefined
      unwatch()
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
        shownAt = Date.now()
        covering = window.tabs.getState().activeTabId ?? undefined
        if (ask.text !== undefined) parkUnderWords(before, covered)
        if (stopListening === undefined) {
          const reword = (): void => {
            const again = shown === undefined ? undefined : viewOf(shown)
            if (again !== undefined) send({ type: 'view', view: again })
            tell()
          }
          const unsubscribe = [onNameSchemeChange(reword), onNodeStartingChange(reword)]
          stopListening = () => { for (const stopOne of unsubscribe) stopOne() }
        }
        watch(ask)
        follow(ask, before, reopenedFor(ask))
        if (ask.text !== undefined) return view
        const steps = wordsFor(ask)
        given = JSON.stringify(steps)
        return { ...view, steps }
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
