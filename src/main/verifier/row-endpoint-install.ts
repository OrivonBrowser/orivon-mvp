// Binds the fetch of a row's server (`row-endpoints.ts`) to this process: the route's own requests (`ownFetchForTab`, which signs in to a tunnel's front and never falls back to another way), this computer's resolver and
// the pinned dial where no proxy applies, whether an integration runs, and the meter its requests are counted in. Tied to Electron through `net`.
import { net } from 'electron'
import { createControlLimiter } from '../../broker/transport/control-limiter.js'
import type { Principal } from '../../broker/policy/principal.js'
import { electronResolveSite } from '../../loader/electron/resolve.js'
import { systemRoots } from '../../protocols/system-roots.js'
import { createDirectFetch } from '../../protocols/verifier-host/direct-fetch.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { integrationRuns } from '../integration-host/integration-off.js'
import { hostRoadCarried } from '../route/host-road.js'
import { fetchSigningInToNames, ownFetchForTab, ownRequestsTunnelled } from '../route/own-requests.js'
import { onSystemProxyAppliesChanged } from '../route/system-proxy.js'
import { ccipDirectFor } from './host-proxy.js'
import { rowEndpointsOf } from './row-endpoints.js'
import type { RowCall } from './row-endpoints.js'
import { rowTransportOf } from './row-endpoint-transport.js'
import { ethTestSeam } from './test-seam.js'
import type { ClaimedRow } from '../../integrations/claimed-schemes.js'
import type { CallRow } from '../../contracts/index.js'

/** How long the answer to whether a proxy applies to a server is kept: as long as the browser keeps the system's own answer, for a change nothing told of. */
const PROXY_READ_MS = 5_000

/**
 * The `endpointOf` for `protocolRowOf`, made over the registry's rows: a request to a row's server is the declaring integration's, counted to the declaring integration in a bucket of its own, filled at the rate a host's control calls are and never the host's bucket (a reader's reads would otherwise spend the control calls of the integration that
 * declared the server), and answered `unavailable` once the integration is off or removed.
 */
export function installRowEndpoints (entries: () => readonly IntegrationEntry[]): (call: RowCall) => (declared: NonNullable<ClaimedRow['endpoint']>) => CallRow['endpoint'] {
  // Not the host subsystem's limiter: that one meters every control call of an integration's host, which a reader of its rows must not be able to drain.
  const meter = createControlLimiter(() => Date.now())
  // Main's default trust is Node's list, and a program that inspects HTTPS answers with a certificate only the system knows.
  const directFetch = createDirectFetch({ secureContext: systemRoots.context })
  // Whether a proxy applies to a server is asked of the system about that server, which a PAC script can answer apart from every other. The question costs a probe, so its answer is kept a while and not asked for every block a reader
  // asks; a change of the system's proxy drops every answer, and one still in flight then says a proxy applies, as a check that cannot answer does.
  const proxyReads = new Map<string, { readonly at: number, readonly noProxy: Promise<boolean> }>()
  let changes = 0
  onSystemProxyAppliesChanged(() => {
    changes += 1
    proxyReads.clear()
  })
  const noProxy = async (origin: string): Promise<boolean> => {
    let read = proxyReads.get(origin)
    if (read === undefined || Date.now() - read.at > PROXY_READ_MS) {
      read = { at: Date.now(), noProxy: ccipDirectFor(ethTestSeam() !== undefined, `${origin}/`).catch(() => false) }
      proxyReads.set(origin, read)
    }
    const asked = changes
    return await read.noProxy && asked === changes
  }
  return rowEndpointsOf({
    transportOf: rowTransportOf({
      fetchOn: (route) => ownFetchForTab(fetchSigningInToNames(async (url, init) => await net.fetch(url, init)), route),
      resolveHost: electronResolveSite,
      directFetch,
      noProxy,
      ownTunnelled: ownRequestsTunnelled,
      namesCarried: hostRoadCarried
    }),
    allowLoopback: () => ethTestSeam()?.recordUrlsOnLoopback === true,
    runs: (principal: Principal) => integrationRuns(entries(), principal, false),
    meter: (principal: Principal) => meter.tryConsume(principal)
  })
}
