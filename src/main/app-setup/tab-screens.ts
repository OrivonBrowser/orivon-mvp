// What one tab shows when an app's first visit needs a sheet (ADR-0076): the question or the warning, over a cover
// that has stopped moving. The page under it is an ordinary website until then. Follows the tab itself: another
// navigation, a document of another origin, or its destruction ends the visit's screens at once.
import type { WebContents } from 'electron'
import { originFromUrl } from '../../broker/policy/origin.js'
import { ADDRESSES } from '../../protocols/address.js'
import { LOADING_SCREEN_OVERLAY } from '../loading-screen/loading-screen-watch.js'
import { claimCover } from '../loading-screen/claim.js'
import type { requestSlot } from '../overlays/tab-slots.js'
import type { SetupSheet } from '../install/first-visit.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { awaitSheetAnswer, SETUP_SHEET_OVERLAY } from './setup-sheet-overlay.js'
import type { SheetChoice } from './setup-sheet-overlay.js'
import { coverFor, sheetProblem, sheetView } from './setup-text.js'
import type { CoverState } from './setup-text.js'

export interface TabScreens {
  /** Replaces the page the tab is running with an empty one, in place: the history keeps one entry, and nothing of the page runs on. Resolves once that has committed, or a moment's wait has passed. */
  blank: () => Promise<void>
  /** Resolves what the person chose; `leave` too when the sheet went away without an answer. */
  sheet: (sheet: SetupSheet) => Promise<SheetChoice>
  /** Covers the tab with `state`'s words at once, with no wait, until `end`. Does nothing to a tab that moved on. */
  cover: (state: CoverState) => void
  /** Reloads the tab from the network and ends the screens once the new page is ready, or the reload fails or stops. Does nothing to a tab that moved on. */
  reloadFresh: () => void
  /**
   * Ends the screens once the tab shows a new document that is ready, and reloads nothing: whoever loads the tab does. For a tab that has no renderer, which has nothing to
   * reload yet. The tab may be sent to the session an app runs in meanwhile, which replaces its contents: the watch follows the tab to the contents it then holds. Ends at once when
   * the tab closes, leaves the site, fails or stops loading, and after `RELOAD_COVER_LIMIT_MS` whatever happens. Does nothing to a tab that moved on.
   */
  endWhenReady: () => void
  /** Takes every screen of this visit away. Idempotent. */
  end: () => void
  /** The tab started another navigation or was destroyed: whatever was asked of it is no longer about this page. */
  moved: () => boolean
  /** Resolves when the page the visit began on has finished loading, or can no longer finish (the tab moved on, was destroyed, or the screens ended); at once when it is not loading. Never rejects. */
  pageLoaded: () => Promise<void>
  /** Aborts when the tab moves on: a download that nobody is waiting for stops. */
  readonly signal: AbortSignal
  /** Which tab this is, as a value that outlives its contents: entering an app swaps the contents for ones in the app's own session. */
  tab: () => TabRef
  /** Ends the screens, then sends the tab to `url` through the address bar's own path, which puts it in the session an app of that address runs in. Does nothing to a tab that moved on. */
  navigate: (url: string) => void
  /** Ends the screens, then the tab leaves its page: back when it can, else home. Does nothing to a tab that moved on. */
  leavePage: () => void
  /** Ends the screens, and stops the navigation still pending in the tab. Does nothing to a tab that moved on. */
  stop: () => void
}

/** A tab of a window, whatever contents it holds now. */
export interface TabRef {
  readonly window: ShellWindow
  readonly tabId: string
}

/** The screens for `contents`' visit to `address`, or undefined for a web contents no window holds as a tab. */
export type TabSetup = (contents: WebContents, address: string) => TabScreens | undefined

export interface TabSetupDeps {
  readonly findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null
  readonly ask: typeof requestSlot
  /** Builds the cover's view ahead of its show. */
  readonly prewarm: (window: ShellWindow) => void
  readonly newToken: () => string
  readonly navigate: (window: ShellWindow, tabId: string, url: string) => void
  readonly leavePage: (window: ShellWindow, tabId: string) => void
  /** Puts an empty page in place of the one the contents run; resolves when it has committed (or given up waiting). */
  readonly blank: (contents: WebContents) => Promise<void>
  /** Stops the navigation the contents have pending. */
  readonly stop: (contents: WebContents) => void
  /** Reloads the contents' page, skipping the HTTP cache. */
  readonly reload: (contents: WebContents) => void
  /** The contents the tab holds now: not the ones it began with once an app's session replaced them; undefined for a tab that is closed. */
  readonly liveContents: (window: ShellWindow, tabId: string) => WebContents | undefined
}

/** A reload that has neither committed nor failed nor stopped after this long no longer holds the cover. */
export const RELOAD_COVER_LIMIT_MS = 60_000

/** A navigation cancelled by a newer one, by the person, or because it became a download. */
const ERR_ABORTED = -3

/** What `deps.blank` loads: the address a navigation of this visit's own makes itself known by. */
const BLANK_URL = 'about:blank'

export function createTabSetup (deps: TabSetupDeps): TabSetup {
  return (contents, address) => {
    const found = deps.findTab(contents)
    if (found === null) return undefined
    const { window, tabId } = found
    let ended = false
    let moved = false
    /** This visit asked for an empty page and has not yet seen it start loading: a page whose own unload handler objected may let go only when the person confirms, long after the wait. */
    let blankOutstanding = false
    let blanked = false
    const gone = new AbortController()
    let cover: { cancel: () => void } | undefined
    let sheet: { cancel: () => void } | undefined
    let release: (() => void) | undefined
    let forgetAnswer: (() => void) | undefined
    let settleSheet: ((choice: SheetChoice) => void) | undefined
    let stopWatchingReload: (() => void) | undefined
    const loadWaits = new Set<() => void>()

    const askCover = (state: CoverState): void => {
      if (ended) return
      release ??= claimCover(contents)
      deps.prewarm(window)
      const text = coverFor(state)
      const mine = deps.ask({ window, tabId, slot: 'cover', overlay: LOADING_SCREEN_OVERLAY, payload: { url: address, text }, closed: () => { if (cover === mine) cover = undefined } })
      cover = mine
    }

    const end = (): void => {
      if (ended) return
      ended = true
      contents.removeListener('did-start-navigation', onNavigation)
      contents.removeListener('did-navigate', onCommitted as never)
      contents.removeListener('destroyed', onDestroyed)
      settleSheet?.('leave')
      sheet?.cancel()
      cover?.cancel()
      sheet = cover = undefined
      forgetAnswer?.()
      stopWatchingReload?.()
      for (const finish of [...loadWaits]) finish()
      release?.()
    }

    const moveOn = (): void => {
      moved = true
      gone.abort()
      end()
    }
    const visitOrigin = originFromUrl(address)
    /** Set by `watchReady` once it follows the tab: switches the watch to the contents the tab holds now, which it does when those are not these. */
    let followTab: (() => void) | undefined
    /** Whether the tab holds other contents than the ones this visit began in: its view was swapped, and these are the retired view's (parked on an empty page, not destroyed). */
    const retired = (): boolean => {
      const held = deps.liveContents(window, tabId)
      return held !== undefined && held !== contents
    }
    const onNavigation = (details: { isMainFrame: boolean, isSameDocument: boolean, url?: string }): void => {
      if (!details.isMainFrame || details.isSameDocument) return
      // The page loads, reloads and follows its own links as an ordinary website while it is asked about: only leaving the origin is the person moving on.
      if (visitOrigin !== null && details.url !== undefined && originFromUrl(details.url) === visitOrigin) return
      // The empty page this visit put in place of the app's is not the person moving on, however late it arrives.
      if (blankOutstanding && details.url === BLANK_URL) { blankOutstanding = false; return }
      // A tab whose view was swapped retires the old view by loading an empty page into it: that is the swap the watch follows, the same as the old view's destruction, not the person moving on.
      if (followTab !== undefined && retired()) { followTab(); return }
      moveOn()
    }
    const live = (): boolean => !moved && !ended && !contents.isDestroyed()
    /** Ends the screens, and says whether the tab is still the one this visit began in: the caller may then act on it. */
    const handOver = (): boolean => {
      const still = !moved && !contents.isDestroyed()
      end()
      return still
    }
    // A navigation that started before these screens were built, or that was sent on to another site, is only known by what commits.
    const onCommitted = (_event: unknown, url: string): void => {
      if (visitOrigin !== null && originFromUrl(url) === visitOrigin) return
      if (blanked && url === BLANK_URL) return
      // The empty page of a retired view, as in `onNavigation`.
      if (followTab !== undefined && retired()) { followTab(); return }
      moveOn()
    }
    /** Set while `watchReady` follows the tab: its contents being destroyed may be a replacement, not the tab closing. */
    let following = false
    const onDestroyed = (): void => { if (!following) moveOn() }

    /** `end` finishes every wait, and every way the tab moves on ends in `end`, so no wait outlives the visit. */
    const pageLoaded = (): Promise<void> => new Promise<void>((resolve) => {
      if (!live() || !contents.isLoading()) { resolve(); return }
      const finish = (): void => {
        contents.removeListener('did-stop-loading', finish)
        loadWaits.delete(finish)
        resolve()
      }
      contents.on('did-stop-loading', finish)
      loadWaits.add(finish)
    })
    contents.on('did-start-navigation', onNavigation as never)
    contents.on('did-navigate', onCommitted as never)
    contents.on('destroyed', onDestroyed)

    /**
     * Ends the screens once the tab's new document is ready: its own `dom-ready` after a main-frame commit, the rule `../loading-screen/` applies. A failed or stopped load,
     * or a renderer that dies, ends them too. With `follow`, contents the tab is given instead (an app's session replaces them) are watched from then on.
     */
    const watchReady = (follow: boolean): void => {
      following = follow
      let watched = contents
      let committed = false
      let loading = false
      const timer = setTimeout(end, RELOAD_COVER_LIMIT_MS)
      const onCommit = (): void => { committed = true }
      const onStart = (): void => { loading = true }
      const onReady = (): void => { if (committed) end() }
      const onFail = (_event: unknown, code: number, _name: string, _url: string, isMainFrame: boolean): void => { if (isMainFrame && code !== ERR_ABORTED) end() }
      const onStop = (): void => { if (loading) end() }
      const onGone = (): void => { end() }
      const onReplaced = (): void => {
        unwatch(watched)
        const next = deps.liveContents(window, tabId)
        if (next === undefined || next === watched || next.isDestroyed()) { moveOn(); return }
        if (next.getURL() !== '' && !next.isLoading()) { end(); return }
        watched = next
        committed = loading = false
        watch(next)
      }
      // The view the tab began in may be retired without being destroyed: the watch then goes to the tab's new contents once, and the retired view's loads after that are no concern of it.
      if (follow) {
        let handedOver = false
        followTab = () => { if (handedOver) return; handedOver = true; onReplaced() }
      }
      const watch = (target: WebContents): void => {
        target.on('did-navigate', onCommit)
        target.on('did-start-loading', onStart)
        target.on('dom-ready', onReady)
        target.on('did-fail-load', onFail as never)
        target.on('did-stop-loading', onStop)
        target.on('render-process-gone', onGone)
        if (follow) target.on('destroyed', onReplaced)
      }
      const unwatch = (target: WebContents): void => {
        target.removeListener('did-navigate', onCommit)
        target.removeListener('did-start-loading', onStart)
        target.removeListener('dom-ready', onReady)
        target.removeListener('did-fail-load', onFail as never)
        target.removeListener('did-stop-loading', onStop)
        target.removeListener('render-process-gone', onGone)
        target.removeListener('destroyed', onReplaced)
      }
      stopWatchingReload = () => { clearTimeout(timer); unwatch(watched) }
      watch(contents)
    }
    /** Reloads the contents and ends the screens once the new document is ready. */
    const reloadFresh = (): void => {
      if (!live()) return
      watchReady(false)
      deps.reload(contents)
    }
    const endWhenReady = (): void => { if (live()) watchReady(true) }

    return {
      cover: (state) => { if (live()) askCover(state) },
      reloadFresh,
      endWhenReady,
      sheet: async (shown) => {
        if (ended) return 'leave'
        askCover({ kind: shown.kind, name: shown.name })
        const token = deps.newToken()
        return await new Promise<SheetChoice>((resolve) => {
          settleSheet = (choice) => { settleSheet = undefined; resolve(choice) }
          forgetAnswer = awaitSheetAnswer(token, (choice) => {
            settleSheet?.(choice)
            sheet?.cancel()
          })
          const mine = deps.ask({
            window, tabId, slot: 'center', overlay: SETUP_SHEET_OVERLAY,
            payload: { ...sheetView(shown, ADDRESSES.displayUrl(address), token), problem: sheetProblem(shown, visitOrigin ?? '') },
            closed: () => { if (sheet === mine) sheet = undefined; forgetAnswer?.(); settleSheet?.('leave') }
          })
          sheet = mine
        })
      },
      blank: async () => {
        if (!live()) return
        blankOutstanding = true
        blanked = true
        await deps.blank(contents)
      },
      end,
      moved: () => moved || contents.isDestroyed(),
      pageLoaded,
      signal: gone.signal,
      tab: () => ({ window, tabId }),
      navigate: (url) => { if (handOver()) deps.navigate(window, tabId, url) },
      leavePage: () => { if (handOver()) deps.leavePage(window, tabId) },
      stop: () => { if (handOver()) deps.stop(contents) }
    }
  }
}
