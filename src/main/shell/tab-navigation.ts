// Where a tab's page goes next: the address bar's and the dashboard's navigate,
// back, forward, reload, and asking a page to leave HTML fullscreen. Functions
// over the tab lookup TabManager gives them, so none of it holds tab state.
import type { WebContents } from 'electron'
import { typedAddress } from '../browsing/typed-address.js'
import { pendingOf } from './signals/pending-address.js'
import { aliasToInternal, viewSourceTarget } from '../pages/internal-aliases.js'
import { parseInternalUrl } from '../pages/internal-pages.js'
import type { InternalPageId } from '../pages/internal-pages.js'
import { deferUntilWebReady } from '../startup/web-ready.js'
import { BLANK_URL } from './tab-factory.js'
import { startNavigation } from './leave-page-prompt.js'
import { repartitionForTarget, stepOutOfView } from './load-in-tab.js'
import type { TabRecord } from './tab-types.js'
import { EXIT_FULLSCREEN_WORLD_ID } from './tab-view.js'

export interface NavigationEnv {
  readonly record: (id: string) => TabRecord | undefined
  readonly liveWebContents: (id: string) => WebContents | undefined
  readonly openInternal: (page: InternalPageId, path: string) => void
  /** The source of an http(s) address in a tab beside the active one. False when none opened. */
  readonly viewSource: (url: string) => boolean
  /** An address in a new tab in front, right of tab `id`. */
  readonly openBeside?: (id: string, url: string) => void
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
  const { target, search } = resolveTarget(env, rawInput)
  // A preview stays on its own files: what is typed opens in a tab of its own.
  if (record.preview !== undefined && env.openBeside !== undefined) {
    if (target !== BLANK_URL) env.openBeside(id, target)
    return
  }
  // A search the person typed shows its address from now on: the page of a name can wait seconds for the name's proof, and the bar
  // keeps no earlier address meanwhile. Only text read as a search; a typed address, a link and a page's own navigation never do.
  if (search && pendingOf(target) !== undefined) record.typedSearch = target
  else delete record.typedSearch

  if (repartitionForTarget(id, record, target)) return

  const contents = record.view.webContents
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

/** The address of the last committed entry: `getURL()` can already read a navigation that is still in flight. */
function committedUrl (wc: WebContents): string | undefined {
  const entry = wc.navigationHistory.getEntryAtIndex(wc.navigationHistory.getActiveIndex()) as { url: string } | null
  return entry?.url
}

/** Reload, or while a navigation has started and not committed, a restart of that navigation: `wc.reload()` would
 * drop it and reload the page before it. Only a web address restarts, through the address bar's own path, so a
 * scheme the page itself was refused never loads as if browser-initiated. */
export function reloadTab (env: NavigationEnv, id: string): void {
  const wc = env.liveWebContents(id)
  if (wc === undefined) return
  const pending = env.record(id)?.inflightUrl
  if (pending !== undefined && wc.isLoadingMainFrame() && /^https?:\/\//i.test(pending) && pending !== committedUrl(wc)) {
    navigateTab(env, id, pending)
    return
  }
  startNavigation(wc, () => { wc.reload() })
}

/** Rejected omnibox input (a dangerous scheme, or empty) never reaches `loadURL` -- it falls back
 * to a plain blank page, never the dashboard (BLANK_URL's own doc), so a bad paste is visible and safe. */
function resolveTarget (env: NavigationEnv, rawInput: string): { readonly target: string, readonly search: boolean } {
  const result = typedAddress(rawInput, env.searchUrl, env.gatewayTarget)
  return result.kind === 'reject' ? { target: BLANK_URL, search: false } : { target: result.url, search: result.kind === 'search' }
}
