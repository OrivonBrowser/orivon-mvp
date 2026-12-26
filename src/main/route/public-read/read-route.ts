// How a read of a public page reaches a website, the one place the road of a read is chosen and its two halves are made to agree: the name is looked up and judged
// (the fence), and then the request is made. While the name relay runs and the request does not leave by a tunnel both halves are the relay's: the lookup is the
// relay's, kept for the pin, and the request is made to the address that was judged (`pinned-road.ts`). Otherwise the fence asks this computer's resolver and the
// request is judged by the road of the proxy the session names (`proxy-road.ts`) and by the address the response came from (`connection-watch.ts`). Electron-free:
// everything it reaches is handed in by `../../standards/install-web-fetch.ts`.
import { ADDRESSES } from '../../../protocols/address.js'
import type { FenceHost } from '../../../protocols/verifier-host/url-fence.js'
import type { OwnFetch } from '../own-requests.js'
import { connectionChecked, type ConnectLedger } from './connection-watch.js'
import type { PinnedRoad } from './pinned-road.js'
import { readRoadOf, type ProxyResolver, type ReadRoad } from './proxy-road.js'

export interface ReadRouteDeps {
  /** How a request about `routeOrigin` leaves now (`ownRouteFor`). */
  readonly routeOf: (routeOrigin: string | undefined) => 'ordinary' | 'tunnel' | 'direct'
  /** The request of this process for the route of `routeOrigin`, in the session that route is. */
  readonly sendBy: (routeOrigin: string | undefined) => OwnFetch
  /** The proxy the session names for `url`, in the words of its script's list, or undefined when it cannot say. */
  readonly proxyAnswerFor: (routeOrigin: string | undefined, url: string) => Promise<string | undefined>
  /** This computer's lookup of a name, for the fence while the relay does not run. */
  readonly resolveHost: ProxyResolver
  /** The lookup that judges the host of a proxy. */
  readonly judgeProxyWith: ProxyResolver
  readonly ledger: ConnectLedger
  /** The open road of a test build: a proxy on this computer or a local network is let through, judged by nothing. */
  readonly openRoad: () => boolean
  readonly pinned: PinnedRoad
  /** Whether this computer's own requests leave by a front that decides a name on the integration path now. Left out: they do not. */
  readonly namesCarried?: () => boolean
}

/** What a read is given: the fence for its names, the send for its requests, and the road the last of them took. */
export interface ReadRoute {
  readonly fence: FenceHost
  readonly send: OwnFetch
  readonly road: () => ReadRoad | undefined
}

/** The route of a read about `routeOrigin`, over https unless the caller reads over http (`orivon.fetch` reads a web address a tab opens over http). */
export function createReadRoute (deps: ReadRouteDeps): (routeOrigin: string | undefined, scheme?: 'http' | 'https') => ReadRoute {
  return (routeOrigin, scheme = 'https') => {
    const read = deps.pinned.forRead()
    let last: ReadRoad | undefined
    // Whether a name on the integration path is carried by a front on this read's road: a tunnel's, or the one this computer's requests are pointed at.
    const frontCarries = (): boolean => {
      const way = deps.routeOf(routeOrigin)
      return way === 'tunnel' || (way === 'ordinary' && deps.namesCarried?.() === true)
    }
    const fence: FenceHost = {
      frontCarries,
      // A name asked through a tunnel is resolved at its far end, so none is looked up here; the check still judges every literal address.
      resolveHost: async (name) => await read.lookup(name, scheme) ?? await deps.resolveHost(name),
      farEnd: deps.routeOf(routeOrigin) === 'tunnel'
    }
    const send = connectionChecked(deps.sendBy(routeOrigin), {
      ledger: deps.ledger,
      road: async (url) => {
        // The front decides and judges such a name: the proxy the session names is that front, which would read as one inside.
        if (ADDRESSES.onIntegrationPath(new URL(url).hostname) && frontCarries()) return (last = 'unjudged')
        last = await readRoadOf({ route: deps.routeOf(routeOrigin), relayRuns: deps.pinned.runs() }, async () => await deps.proxyAnswerFor(routeOrigin, url), deps.judgeProxyWith, deps.openRoad())
        return last
      },
      pinned: read.send
    })
    return { fence, send, road: () => last }
  }
}
