// What happens when a server or a proxy asks for a username and password. A server: a tab gets a sheet, anything else keeps
// Electron's own answer (cancel). A proxy is everybody's: proxy-login.ts answers it. Pure over its dependencies, so a fake app can
// drive it.
import type { AuthenticationResponseDetails, AuthInfo, WebContents } from 'electron'
import type { requestSlot } from '../overlays/tab-slots.js'
import type { ShellWindow } from '../shell/window-registry.js'
import { AUTH_SHEET_OVERLAY } from './auth-names.js'
import type { AuthChallenges, AuthServer } from './auth-queue.js'
import { answerProxy } from './proxy-login.js'
import type { AskedRequests, ProxyLoginDeps } from './proxy-login.js'

export interface LoginDeps {
  readonly challenges: AuthChallenges
  readonly findTab: (contents: WebContents) => { window: ShellWindow, tabId: string } | null
  /** Changes when the tab starts a new main-frame navigation. */
  readonly loadOf: (contents: WebContents) => number
  readonly ask: typeof requestSlot
  /** Shows the address a page is waiting on in the tab, or null to stop: the sheet names its server, the tab names the page. */
  readonly pending?: (contents: WebContents, url: string | null) => void
  /** Whether these web contents are the hidden page of an integration's host: what it asks the network for is asked for the pages that wait, as a host process's requests are. */
  readonly ofIntegration: (contents: WebContents) => boolean
  /** The address the browser, not a page, started the tab's last navigation with; null otherwise. */
  readonly startedByBrowser: (contents: WebContents) => string | null
  readonly proxies: ProxyLoginDeps & {
    readonly requests: AskedRequests
    /** Whether the person asked for the page these web contents load, and not the page before it. */
    readonly openedByPerson: (contents: WebContents) => boolean
  }
}

/** `isMainFrame` is reported but not typed. A build that does not report it leaves every request to be judged by the page the tab is on: a frame's navigation is a navigation request too. */
type LoginDetails = AuthenticationResponseDetails & { isMainFrame?: boolean }

const bare = (host: string): string => host.replace(/^\[|\]$/g, '').toLowerCase()

function portOf (url: URL): number {
  if (url.port !== '') return Number(url.port)
  return url.protocol === 'https:' ? 443 : 80
}

/** Whether `pageUrl` is the page of the server that asked. A page that is not on the web is nobody's match. */
export function isPageOfServer (pageUrl: string, server: AuthServer): boolean {
  let page: URL
  try {
    page = new URL(pageUrl)
  } catch {
    return false
  }
  if (page.protocol !== 'http:' && page.protocol !== 'https:') return false
  return bare(page.hostname) === bare(server.host) && portOf(page) === server.port
}

const hostOf = (address: string): string | null => {
  try {
    return bare(new URL(address).hostname)
  } catch {
    return null
  }
}

/** Whether the tab may name `url`, which it waits on, over the page it still shows and which goes on running: only for
 * that page's own origin, or for a host the person asked for. Another page's choice of address is not named. */
function mayName (url: string, onScreen: string, asked: string | null): boolean {
  try {
    if (new URL(url).origin === new URL(onScreen).origin && /^https?:/.test(onScreen)) return true
  } catch {
    // An empty tab, or an address with no origin: only what the person asked for names it.
  }
  return asked !== null && hostOf(asked) === hostOf(url)
}

function showPending (deps: LoginDeps, contents: WebContents, url: string | null): void {
  if (url === null || mayName(url, contents.getURL(), deps.startedByBrowser(contents))) deps.pending?.(contents, url)
}

export function handleLogin (
  deps: LoginDeps,
  event: { preventDefault: () => void, defaultPrevented?: boolean },
  contents: WebContents | null | undefined,
  details: LoginDetails,
  info: AuthInfo,
  callback: (username?: string, password?: string) => void
): void {
  // Answered already by a listener ahead of this one (the front of a routed app answers its own proxy's challenge).
  if (event.defaultPrevented === true) return
  const found = contents === null || contents === undefined ? null : deps.findTab(contents)
  if (info.isProxy) {
    event.preventDefault()
    loginToProxy(deps, contents ?? undefined, found, details, info, callback)
    return
  }
  // Not a tab (an extension's page, a guest, a shell view, a request of the app's own): Electron cancels it.
  if (found === null || contents === null || contents === undefined) return
  event.preventDefault()
  let url: URL
  try {
    url = new URL(details.url)
  } catch {
    callback()
    return
  }
  const server: AuthServer = { scheme: url.protocol.replace(/:$/, ''), host: info.host, port: info.port, isProxy: false, realm: info.realm }
  const mainFrame = details.isMainFrame === true
  const challenge = deps.challenges.add({
    owner: found.window,
    tabId: found.tabId,
    load: deps.loadOf(contents),
    server,
    first: details.firstAuthAttempt,
    insecure: url.protocol === 'http:',
    // A main-frame request is the page the person asked for; anything else is a part of some page.
    mismatch: !mainFrame && !isPageOfServer(contents.getURL(), server)
  }, (answer) => {
    showPending(deps, contents, null)
    if (answer === null) callback()
    else callback(answer.username, answer.password)
  }, () => { showPending(deps, contents, null); slot?.cancel() })
  if (challenge === null) return
  if (mainFrame) showPending(deps, contents, details.url)
  const slot = deps.ask({
    window: found.window,
    tabId: found.tabId,
    slot: 'center',
    overlay: AUTH_SHEET_OVERLAY,
    payload: { id: challenge.id },
    closed: () => { deps.challenges.cancel(challenge.id) }
  })
}

/** A request with no web contents is a host process's (Orivon's own), and the page of an integration's host counts as one; other web contents that are no tab (an extension's page, a shell view) get an answer already given, and never a sheet. */
function loginToProxy (deps: LoginDeps, contents: WebContents | undefined, found: ReturnType<LoginDeps['findTab']>, details: LoginDetails, info: AuthInfo, callback: (username?: string, password?: string) => void): void {
  const page = found !== null && contents !== undefined && details.isMainFrame === true ? contents : undefined
  const waiting = (url: string | null): void => { if (page !== undefined) showPending(deps, page, url) }
  waiting(details.url)
  void answerProxy(deps.proxies, { // orivon:floating-ok -- it catches its own failures
    info,
    request: deps.proxies.requests.of(contents === undefined ? `process ${String(details.pid)}` : `contents ${String(contents.id)}`, details.url, details.firstAuthAttempt),
    ...(found === null || contents === undefined ? {} : { tab: { ...found, contents } }),
    opened: page !== undefined && deps.proxies.openedByPerson(page),
    knownOnly: contents !== undefined && found === null && !deps.ofIntegration(contents),
    contents
  }, (username, password) => {
    waiting(null)
    if (username === undefined) callback()
    else callback(username, password)
  })
}
