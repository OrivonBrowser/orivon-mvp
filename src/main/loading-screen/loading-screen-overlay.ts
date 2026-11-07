// The screen over a tab whose protocol page is loading: a title, the address and a line of detail, drawn over the whole
// page area. The tab's watcher asks for it with the address; this wording comes from the protocol's descriptor. A first
// visit to an app (../app-setup/) asks with its own words instead, for an address no protocol has a screen for.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import type { LoadSteps } from '../../protocols/resolution/progress.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import { LOAD_ROUTES } from '../verifier/load-steps-check.js'
import { requestPartition } from '../verifier/partition.js'
import { onNameSchemeChange } from '../verifier/name-scheme-events.js'
import type { OverlayDef, OverlayHandler, OverlayWindow } from '../overlays/overlay-types.js'
import { slotClosed } from '../overlays/tab-slots.js'
import { ADDRESS_LIMIT } from '../sad-tab/sad-tab-text.js'
import { onLoadProgress } from './load-progress-store.js'
import { LOADING_SCREEN_OVERLAY } from './loading-screen-watch.js'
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

/** What the screen says for `ask` now, or undefined when no protocol words a screen for its address. */
function viewOf (ask: Ask): LoadingScreenView | undefined {
  const screen = ask.text ?? BUILTIN_ADDRESSES.loadingScreenFor(ask.url)
  if (screen === undefined) return undefined
  return { title: screen.title, detail: screen.detail ?? '', address: BUILTIN_ADDRESSES.displayUrl(ask.url).slice(0, ADDRESS_LIMIT), busy: ask.text?.busy ?? true }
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

/** The site an ask shows, as the person reads its address: the scheme and the name, not the path. The endpoint a typed address leaves from and the origin it redirects to read the same. */
function siteOf (ask: Ask): string | undefined {
  return /^[a-z][a-z0-9+.-]*:\/\/[^/?#]+/i.exec(BUILTIN_ADDRESSES.displayUrl(ask.url))?.[0].toLowerCase()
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
    /** The load whose steps the screen follows: `cutoff`, when the navigation it covers began; `from`, when the load the last steps came from began. */
    let following: { key: string, cutoff: number | undefined, from: number | undefined, stop: () => void } | undefined
    /** The last steps of that load as the screen words them, and the last the page was given. */
    let latest: LoadSteps | undefined
    let given: LoadSteps | undefined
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
     * The store may tell what it holds before `onLoadProgress` returns or a moment after; either way it reaches the page after the show that opened the screen, not before it:
     * a page that is warm already would take an earlier report for the previous load's and start over.
     */
    const follow = (ask: Ask, before: Ask | undefined): void => {
      const load = ask.text === undefined ? loadOf(ask.url) : undefined
      const key = load === undefined ? undefined : `${load.host} ${load.partition} ${ask.route}`
      if (key !== undefined && key === following?.key) {
        following.cutoff = ask.startedAt
        return
      }
      const site = siteOf(ask)
      const kept = before !== undefined && before.text === undefined && ask.text === undefined && before.route === ask.route && site !== undefined && site === siteOf(before)
        ? { steps: latest, told: given, from: following?.from }
        : undefined
      unfollow()
      if (load === undefined || key === undefined) return
      let current = true
      let afterShow = false
      const mine = { key, cutoff: ask.startedAt, from: kept?.from, stop: (): void => {} }
      const unsubscribe = onLoadProgress(load.host, load.partition, ask.route, (steps) => {
        if (!current || !followsLoad(steps, mine)) return
        mine.from = steps.startedAt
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
    const stop = (): void => {
      shown = undefined
      stopListening?.()
      stopListening = undefined
      unfollow()
    }
    return {
      show: (payload): LoadingScreenView | undefined => {
        const ask = asAsk(payload)
        const view = ask === undefined ? undefined : viewOf(ask)
        if (ask === undefined || view === undefined) { stop(); close(); return undefined }
        const before = shown
        shown = ask
        stopListening ??= onNameSchemeChange(() => {
          const again = shown === undefined ? undefined : viewOf(shown)
          if (again !== undefined) send({ type: 'view', view: again })
        })
        follow(ask, before)
        given = latest
        return latest === undefined ? view : { ...view, steps: latest }
      },
      request: () => undefined,
      closed: (reason) => {
        // The view is kept, hidden, for the next cover: its page must not go on counting for nobody.
        send({ type: 'stop' })
        stop()
        slotClosed(window, LOADING_SCREEN_OVERLAY, reason)
      },
      disposed: stop
    }
  }
}
