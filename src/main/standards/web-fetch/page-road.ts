// By which way the page reader reads for the page a call began in: that page's tunnel, whatever its website's other pages do and whatever its tab shows by now, or the website's own route when the page is in none, whatever
// tunnel another tab shows it through. A read no page began follows what tabs show of the website. No Electron: what it reaches is handed in by `../install-web-fetch.ts`.
import type { OwnFetch } from '../../route/own-requests.js'
import type { ReadRouteDeps } from '../../route/public-read/read-route.js'
import { keepingAs, readingAs } from '../../route/read-way.js'
import type { ReadWay } from '../../route/read-way.js'
import type { TunnelKind } from '../../route/route-state.js'

export interface PageRoadDeps {
  /** How the page in the web contents `sender` leaves. */
  readonly wayOf: (sender: number) => ReadWay
  /** How a request about `routeOrigin` leaves now (`ownRouteFor`). */
  readonly routeOf: ReadRouteDeps['routeOf']
  /** The request of this process for the route of `routeOrigin`. */
  readonly sendBy: ReadRouteDeps['sendBy']
  /** The request made in the profile of `tunnel`, which fails, and is never made directly, when it cannot be had. */
  readonly sendIn: (tunnel: TunnelKind) => OwnFetch
}

/** The two halves of a read's route for the page `sender`, undefined for a read no page began. */
export function roadForPage (deps: PageRoadDeps, sender: number | undefined): Pick<ReadRouteDeps, 'routeOf' | 'sendBy'> {
  const way = sender === undefined ? undefined : deps.wayOf(sender)
  if (way === undefined) return { routeOf: deps.routeOf, sendBy: deps.sendBy }
  if (way !== 'own') return { routeOf: () => 'tunnel', sendBy: () => deps.sendIn(way) }
  return {
    routeOf: (routeOrigin) => keepingAs(way, () => true, () => deps.routeOf(routeOrigin)),
    sendBy: (routeOrigin) => async (url, init) => await readingAs(way, async () => await deps.sendBy(routeOrigin)(url, init))
  }
}
