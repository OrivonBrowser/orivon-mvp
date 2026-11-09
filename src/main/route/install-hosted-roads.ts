// Puts the watch of the address each response came from in place for the requests made in the default session, and builds from it the roads to hosted services:
// the model providers, the sign-in service of a plan, the pinning service. The browser reports the address of each response (`onResponseStarted`, and
// `onBeforeRedirect` for a redirect), and only while such a request is in flight, since the listener sees every request of every page. Tied to Electron through `net`
// and `session`; `hosted-road.ts` holds the judging.
import type { FenceHost } from '../../protocols/verifier-host/url-fence.js'
import { net, session } from 'electron'
import { electronResolveHost } from '../../loader/electron/resolve.js'
import { fixtureAddress, fixtureConnects } from '../dev/dev-web-fetch.js'
import { setHostedRoadReader } from '../diagnostics/hosted-road-hook.js'
import { webRequestOwnerFor } from '../sessions/web-request-owner.js'
import { createConnectLedger } from '../standards/web-fetch/connection-watch.js'
import type { ConnectLedger } from '../standards/web-fetch/connection-watch.js'
import { roadOf } from '../standards/web-fetch/proxy-road.js'
import type { ReadRoad } from '../standards/web-fetch/proxy-road.js'
import { hostedRoad, RefusalCounts } from './hosted-road.js'
import type { RoadName } from './hosted-road.js'
import { ownFetch, ownRouteFor } from './own-requests.js'
import type { OwnFetch } from './own-requests.js'

const WEB_URLS = { urls: ['https://*/*'] }

/** What judging the requests made in the default session takes: the reports of where each response came from, the road each request leaves by, and the lookup of a name. */
export interface DefaultSessionWatch {
  readonly ledger: ConnectLedger
  readonly road: (url: string) => Promise<ReadRoad>
  /** Read at each use: whether a tunnel carries the request changes with the person's setting. */
  readonly fence: () => FenceHost
}

export function watchDefaultSession (): DefaultSessionWatch {
  const ledger = createConnectLedger({
    attach: () => {
      const owner = webRequestOwnerFor(session.defaultSession)
      const taken = [
        owner.onResponseStarted(WEB_URLS, (url) => ledger.watching(url), (details) => { ledger.reached(details.url, (details as { ip?: string }).ip) }),
        owner.onBeforeRedirect(WEB_URLS, (url) => ledger.watching(url), (details) => { ledger.reached(details.url, details.ip) })
      ]
      return () => { for (const handle of taken) handle.remove() }
    },
    standsFor: (url) => fixtureConnects(url)
  })
  return {
    ledger,
    // Through a tunnel the far end resolves the name and the front is what connected; otherwise a proxy for the address, if the session has one, is told apart (`proxy-road.ts`).
    road: async (url) => {
      if (ownRouteFor() === 'tunnel') return 'unjudged'
      let answer: string | undefined
      try {
        answer = await session.defaultSession.resolveProxy(url)
      } catch {
        answer = undefined
      }
      return await roadOf(answer, electronResolveHost)
    },
    fence: () => ({ resolveHost: async (name) => fixtureAddress(name) ?? await electronResolveHost(name), farEnd: ownRouteFor() === 'tunnel' })
  }
}

/** Refusals of every hosted road of this process, by road and reason: one count for the report, whoever installs a road. */
const counts = new RefusalCounts()

/** The way to make the hosted road of `name`: the person's route, held to a public address, counting what it refuses under `name`. Reports what the roads refused. */
export function installHostedRoads (): (name: RoadName) => OwnFetch {
  setHostedRoadReader(() => counts.reading())
  const watch = watchDefaultSession()
  const send = ownFetch(async (url, init) => await net.fetch(url, init))
  return (name) => hostedRoad({ send, ledger: watch.ledger, road: watch.road, fence: watch.fence, refused: (reason) => { counts.record(name, reason) } })
}
