// Where a tab's page goes next: the address bar's and the dashboard's navigate,
// back, forward, reload, and asking a page to leave HTML fullscreen. Functions
// over the tab lookup TabManager gives them, so none of it holds tab state.
import type { WebContents } from 'electron'
import { typedAddress } from '../browsing/typed-address.js'
import { pendingOf } from './signals/pending-address.js'
import { aliasToInternal, viewSourceTarget } from '../pages/internal-aliases.js'
import { parseInternalUrl } from '../pages/internal-pages.js'
import { committedPageUrl } from '../sessions/top-frame-origin.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import { deferUntilWebReady } from '../startup/web-ready.js'
import { BLANK_URL } from './tab-factory.js'
import { startNavigation } from './leave-page-prompt.js'
import { repartitionForTarget, stepOutOfView } from './load-in-tab.js'
import type { TabRecord } from './tab-types.js'
import { EXIT_FULLSCREEN_WORLD_ID } from './tab-view.js'
import { forgetStarter } from './page-started-load.js'

export interface NavigationEnv {
  readonly record: (id: string) => TabRecord | undefined
  readonly liveWebContents: (id: string) => WebContents | undefined
  readonly openInternal: (page: InternalPageId, path: string) => void
  /** The source of an http(s) address in a tab beside the active one. False when none opened. */
  readonly viewSource: (url: string) => boolean
  readonly searchUrl: ((query: string) => string | undefined) | undefined
  /** The address of the name a gateway address opens as, when it does (../name-gateways/gateway-redirect.ts). Absent in tests. */
  readonly gatewayTarget?: (url: string) => string | undefined
}

/** Asks a tab's page to leave HTML fullscreen. In an isolated world, where
 * the page's own script cannot replace `document.exitFullscreen` and so
 * keep the screen. */
export function exitHtmlFullscreen (env: NavigationEnv, id: string): void {
  void env.liveWebContents(id)
    ?.executeJavaScriptInIsolatedWorld(EXIT_FULLSCREEN_WORLD_ID, [{ code: 'document.exitFullscreen()' }])
    // Rejects when the page already left, which is the outcome wanted.
    .catch(() => {})
}

/** Where the omnibox and the dashboard's navigate command both land (chrome-ipc.ts, newtab-ipc.ts). Repartitions
 * via repartitionView() when the target's session, or its app-tab flag, differs (appTabFlagChanged).
 * BLANK_URL has no origin, so a rejected navigation never swaps: the tab keeps its preload. Before web pages
 * may load, an address that is not one of the shell's own pages navigates when they may. */
export function navigateTab (env: NavigationEnv, id: string, rawInput: string): void {
  const record = env.record(id)
  if (record === undefined || record.view.webContents.isDestroyed()) return
  // The address bar and the dashboard's search box are the person typing:
  // an address of one of the shell's own pages opens that page.
  const internal = aliasToInternal(rawInput) ?? parseInternalUrl(rawInput)
  if (internal !== null) {
    env.openInternal(internal.page, internal.path)
    return
  }
  if (deferUntilWebReady(() => { navigateTab(env, id, rawInput) })) return
  // `view-source:` followed by anything but a web address is an ordinary search, as before.
  const source = viewSourceTarget(rawInput)
  if (source !== null && env.viewSource(source)) return
  const { target, search } = resolveTarget(env, rawInput, record.view.webContents.getURL())
  // A search the person typed shows its address from now on: the page of a name can wait seconds for the name's proof, and the bar
  // keeps no earlier address meanwhile. Only text read as a search; a typed address, a link and a page's own navigation never do.
  if (search && pendingOf(target) !== undefined) record.typedSearch = target
  else delete record.typedSearch

  if (repartitionForTarget(id, record, target)) return

  const contents = record.view.webContents
  // This load is the person's: whatever navigation a page had under way is over.
  forgetStarter(contents)
  // A page that asks "Leave this page?" and is stayed on rejects the load as aborted: that is the answer, not a failure.
  // orivon:floating-ok -- `load` swallows every loadURL rejection
  startNavigation(contents, () => { void load(contents, record, target) })
}

async function load (contents: WebContents, record: TabRecord, target: string): Promise<void> {
  try {
    await contents.loadURL(target)
  } catch {
    // Aborted by the page's own question, or failed: either is shown by the tab itself, and a search that never began shows no address.
    if (record.typedSearch === target) delete record.typedSearch
  }
}

/** Back in the view's own list, or past its first page into the tab's outer history (load-in-tab.ts's `stepOutOfView`). */
export function goBack (env: NavigationEnv, id: string): void {
  const contents = env.liveWebContents(id)
  const history = contents?.navigationHistory
  if (contents === undefined || history === undefined) return
  if (history.canGoBack()) startNavigation(contents, () => { history.goBack() })
  else {
    const record = env.record(id)
    if (record !== undefined) stepOutOfView(id, record, 'back')
  }
}

export function goForward (env: NavigationEnv, id: string): void {
  const contents = env.liveWebContents(id)
  const history = contents?.navigationHistory
  if (contents === undefined || history === undefined) return
  if (history.canGoForward()) startNavigation(contents, () => { history.goForward() })
  else {
    const record = env.record(id)
    if (record !== undefined) stepOutOfView(id, record, 'forward')
  }
}

/** Reload, or while a navigation has started and not committed, a restart of that navigation: `wc.reload()` would
 * drop it and reload the page before it. Only a web address restarts. One the browser started, whose address the
 * tab already shows, goes through the address bar's own path. One the page started is started from the page again:
 * loaded by the browser it would be shown as the tab's address over the page that is still on screen, and would
 * reach the site as a load the person asked for. */
export function reloadTab (env: NavigationEnv, id: string): void {
  const wc = env.liveWebContents(id)
  if (wc === undefined) return
  const record = env.record(id)
  const pending = record?.inflightUrl
  // The document that is there: `getURL()` can read a load still in flight, and the active history entry is already
  // the one a step back or forward is on its way to.
  const committed = committedPageUrl(wc) || undefined
  if (pending !== undefined && wc.isLoadingMainFrame() && /^https?:\/\//i.test(pending) && pending !== committed) {
    const shown = wc.getURL()
    if (shown !== committed && (shown === pending || shown === record?.inflightTarget)) navigateTab(env, id, pending)
    else {
      // The frame's own call, which runs while the page is loading (the contents' one waits for it to stop). A page cannot replace `location.assign`.
      // Stopped first: Chromium drops a navigation that repeats the one still pending.
      startNavigation(wc, () => {
        wc.stop()
        void wc.mainFrame.executeJavaScript(`location.assign(${JSON.stringify(pending)})`).catch(() => {})
      })
    }
    return
  }
  startNavigation(wc, () => { wc.reload() })
}

/** Rejected omnibox input (a dangerous scheme, or empty) never reaches `loadURL` -- it falls back
 * to a plain blank page, never the dashboard (BLANK_URL's own doc), so a bad paste is visible and safe. */
function resolveTarget (env: NavigationEnv, rawInput: string, page: string): { readonly target: string, readonly search: boolean } {
  const result = typedAddress(rawInput, env.searchUrl, env.gatewayTarget, page)
  return result.kind === 'reject' ? { target: BLANK_URL, search: false } : { target: result.url, search: result.kind === 'search' }
}
