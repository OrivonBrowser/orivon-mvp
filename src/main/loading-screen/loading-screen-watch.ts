// Follows one tab's web contents and covers the tab with its protocol's loading screen from a moment after a
// navigation to one of that protocol's addresses starts until the page's document is ready. The cover belongs to
// that load only: any other navigation, a failure or a stop takes it away.
import type { WebContents } from 'electron'
import type { LoadingScreen } from '../../protocols/protocol.js'
import type { FetchRoute } from '../../protocols/verifier-host/protocol.js'
import type { requestSlot } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { closeCoverForReadyPage } from './page-ready.js'
import type { PageWatch } from './page-watch.js'

export const LOADING_SCREEN_OVERLAY = 'loading-screen'

/** A load that finishes sooner than this (a cached site, a reload) never flashes the screen. */
export const SHOW_AFTER_MS = 300

/** A navigation cancelled by a newer one, by the person, or because it became a download. */
const ERR_ABORTED = -3

export interface LoadingScreenDeps {
  readonly findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null
  readonly ask: typeof requestSlot
  /** The screen to show while this address loads, or undefined for an address that has none. */
  readonly screenFor: (url: string) => LoadingScreen | undefined
  /** Builds the overlay's view ahead of its show, so the screen appears with its page ready. */
  readonly prewarm: (window: ShellWindow) => void
  /** How the tab's requests for `url` leave: the route its load is told under, which is the tab's own (a tab opened through a tunnel loads the same name apart from one that is not). */
  readonly routeOf: (url: string, contents: WebContents) => FetchRoute
  /** What the tab's page asks for while it loads, which the screen tells of. */
  readonly watchPage: (contents: WebContents) => PageWatch
  /** A first visit to an app owns this tab's cover (`../app-setup/`): the protocol's own screen would replace its words. */
  readonly claimed?: (contents: WebContents) => boolean
}

interface Cover {
  handle: { cancel: () => void } | undefined
  ended: boolean
  readonly window: ShellWindow
  readonly tabId: string
}

/** Every contents watched, each with the way to take its cover from it. */
const watched = new WeakMap<WebContents, () => Cover | undefined>()

/**
 * `replaced`: the contents whose place in the tab these take. A cover over them stays up for the load these start, so the screen tells of that load from its beginning.
 */
export function watchLoadingScreen (contents: WebContents, deps: LoadingScreenDeps, replaced?: WebContents): void {
  if (watched.has(contents)) return
  let timer: ReturnType<typeof setTimeout> | undefined
  let cover: Cover | undefined
  // The previous page's own `dom-ready` can land after the new navigation started: only a commit of the new one lets it count.
  let committed = false
  // Where the navigation is now: a redirect moves it (`ipfs.orivon/<name>` to the name's own origin), and the steps of the load are reported under that host.
  let target = ''
  const page = deps.watchPage(contents)
  // When the navigation began, kept through its redirects: the cover follows the load that started with it, never one a kept mount reports from before.
  let began = 0

  /** Takes the cover away, and says to its close whether it goes because the page's document is ready. */
  const takeAway = (pageReady: boolean): void => {
    page.stop()
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    const old = cover
    cover = undefined
    const handle = old?.handle
    if (old === undefined || handle === undefined) return
    if (pageReady) closeCoverForReadyPage(old.window, old.tabId, () => { handle.cancel() })
    else handle.cancel()
  }
  const withdraw = (): void => { takeAway(false) }
  const isUp = (): boolean => cover?.ended === false

  watched.set(contents, () => {
    const mine = cover
    cover = undefined
    return mine
  })
  cover = replaced === undefined ? undefined : watched.get(replaced)?.()
  // A view that starts no load (a tab put to sleep) has nothing to cover.
  if (isUp()) timer = setTimeout(withdraw, SHOW_AFTER_MS)

  const show = (url: string): void => {
    const found = deps.findTab(contents)
    if (found === null || deps.claimed?.(contents) === true) return
    const mine: Cover = { handle: undefined, ended: false, window: found.window, tabId: found.tabId }
    mine.handle = deps.ask({
      window: found.window,
      tabId: found.tabId,
      slot: 'cover',
      overlay: LOADING_SCREEN_OVERLAY,
      payload: { url, startedAt: began, route: deps.routeOf(url, contents), page: contents.id },
      closed: () => {
        mine.ended = true
        if (cover === mine) cover = undefined
      }
    })
    if (!mine.ended) cover = mine
  }

  contents.on('did-start-navigation', (details) => {
    if (!details.isMainFrame || details.isSameDocument) return
    if (deps.screenFor(details.url) === undefined) { withdraw(); return }
    const found = deps.findTab(contents)
    if (found === null) return
    committed = false
    target = details.url
    began = Date.now()
    page.begin(details.url)
    deps.prewarm(found.window)
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    // A screen already up changes its address in place; a new one waits, so a fast load never shows it.
    if (isUp()) { show(details.url); return }
    timer = setTimeout(() => {
      timer = undefined
      show(target)
    }, SHOW_AFTER_MS)
  })
  contents.on('did-redirect-navigation', (details) => {
    if (!details.isMainFrame) return
    if (deps.screenFor(details.url) === undefined) { withdraw(); return }
    if (details.url === target) return
    target = details.url
    if (isUp()) show(target)
  })
  contents.on('did-navigate', () => {
    committed = true
    page.arrived()
  })
  contents.on('dom-ready', () => { if (committed) takeAway(true) })
  contents.on('did-fail-load', (_event, code, _name, _url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) withdraw()
  })
  contents.on('did-stop-loading', withdraw)
  contents.on('render-process-gone', withdraw)
  contents.on('destroyed', withdraw)
}
