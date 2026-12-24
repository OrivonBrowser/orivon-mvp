// How a page's calls leave: the way of the session it runs in, and nothing else. Every request a page makes itself takes its
// session's proxy, so its `orivon.*` calls, its child processes and the pages it shows take the same way: read here, once, for
// the call being made. What the tab shows or was told at that moment is not asked: a page still running while its tab loads
// another address, closes or swaps its view is in the session it always was in.
// Tied to Electron: a page's session is Electron's.

import type { WebContents } from 'electron'
import { isLocalFileKey } from '../../broker/policy/origin.js'
import { isAppSession } from '../../loader/electron/app-partitions.js'
import { isDashboardSessionFor } from '../newtab/dashboard-sessions.js'
import type { ReadWay } from '../route/read-way.js'
import type { RouteHub } from '../route/route-hub.js'
import { isTunnelKind } from '../route/route-state.js'
import type { PageWay, TunnelKind } from '../route/route-state.js'
import { choiceOfPage, isInTab, tabChoiceOfContents, tunnelOfChoice } from '../route/tab-tunnel.js'
import { wayOfWebsiteSession } from './website-sessions.js'

/** The way of a process that works for a page in a session of its own (`../children/child-host.ts`). */
const workingFor = new WeakMap<object, PageWay>()

/** The tunnel of every page that runs, or ran, in one, by its web contents, whose id is used once in a run: a call goes on after its page is gone. */
const tunnelled = new Map<number, TunnelKind>()

/** Records that everything `contents` calls leaves as the page it works for does. */
export function noteWorksFor (contents: object, way: PageWay): void {
  workingFor.set(contents, way)
  if (isTunnelKind(way) && 'id' in contents && typeof contents.id === 'number') tunnelled.set(contents.id, way)
}

/** Records the tunnel a web contents that was just made runs in, if any: its session is its own for life. */
export function noteTunnelledPage (contents: Pick<WebContents, 'id' | 'session'>): void {
  const way = wayOfWebsiteSession(contents.session)
  if (isTunnelKind(way)) tunnelled.set(contents.id, way)
}

/** The tunnel the page in the web contents `webContentsId` runs, or ran, in; undefined for a page in none. */
export function tunnelOfContents (webContentsId: number): TunnelKind | undefined {
  return tunnelled.get(webContentsId)
}

/**
 * The way of what Orivon reads for the page in the web contents `webContentsId`: the tunnel it runs, or ran, in, else the one its tab
 * was told to use (an integration's dashboard, a page about to be moved there), else `own`.
 */
export function wayOfReadsFor (webContentsId: number): ReadWay {
  return tunnelOfChoice(choiceOfPage(webContentsId)) ?? 'own'
}

/**
 * `wayOfReadsFor` the web contents a question is about, opaque as a dialog holds it: `unknown` for one that is gone, whose reads are not
 * made. Undefined for none, and for one in no tunnel that is no website's page (an app's, a page of the browser's own): what is read for it
 * follows the origin it is about.
 */
export function wayOfReadsIn (contents: unknown): PageWay | undefined {
  const page = contents as WebContents | undefined
  if (page === undefined) return undefined
  if (page.isDestroyed()) return 'unknown'
  const way = wayOfReadsFor(page.id)
  return way !== 'own' || wayOfWebsiteSession(page.session) !== undefined ? way : undefined
}

/**
 * The way `page`, which runs as `origin`, leaves by. `unknown` for a page whose session is none a page of an origin runs in, or
 * that is gone: the call is then refused, never sent by the origin's own way. The dashboard of an integration runs as its site in a
 * sealed session of its own: it leaves by its tab's tunnel, else by the site's own way.
 */
export function wayOfPage (page: Pick<WebContents, 'id' | 'isDestroyed' | 'session'>, origin: string): PageWay {
  const noted = workingFor.get(page)
  if (noted !== undefined) return noted
  if (page.isDestroyed()) return 'unknown'
  const running = page.session
  // A dashboard no tab holds any more cannot say which tab's tunnel it had.
  if (isDashboardSessionFor(running, origin)) return isInTab(page.id) ? tunnelOfChoice(tabChoiceOfContents(page.id)) ?? 'own' : 'unknown'
  return wayOfWebsiteSession(running) ?? (isLocalFileKey(origin) || isAppSession(running) ? 'own' : 'unknown')
}

/** What `wayForWork` reads: who may call as an origin, and the routes. */
interface WorkContext {
  readonly senderAttributed: ((sender: unknown, origin: string) => boolean) | undefined
  readonly routes: { readonly hub: Pick<RouteHub, 'isApp' | 'profileFor'> } | undefined
}

/**
 * The way of a session made to work for `page` (its child processes, the pages it shows): the page's own, fixed when the work
 * starts. `unknown`, which starts nothing, also for a page that is answered no call as `origin` (a website in a temporary tunnel
 * session) and for a website's page that is still where it was while the website has a tunnel now: it is about to be moved there. A
 * dashboard stays where it is, so what works for it takes the site's tunnel.
 */
export function wayForWork (ctx: WorkContext, page: Pick<WebContents, 'id' | 'isDestroyed' | 'session'>, origin: string): PageWay {
  if (ctx.senderAttributed?.(page, origin) === false) return 'unknown'
  const way = wayOfPage(page, origin)
  if (way !== 'own' || ctx.routes === undefined || ctx.routes.hub.isApp(origin)) return way
  const tunnel = ctx.routes.hub.profileFor(origin)
  if (!isTunnelKind(tunnel)) return way
  return isDashboardSessionFor(page.session, origin) ? tunnel : 'unknown'
}
