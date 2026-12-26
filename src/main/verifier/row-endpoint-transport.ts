// How the fetch of a row's server (`row-endpoint.ts`) leaves: on the route of the call it serves. A call on a tunnel's route goes through that tunnel's front, whose far end
// resolves the name, and is never made another way (a tunnel that cannot be had fails the request, as it does every request of the tunnel's websites); a call on this computer's
// own route goes as the browser's own requests do, through the whole-browser tunnel when that is on, pinned to the address the fence checked when no proxy applies. Pure over
// the functions it is handed; `row-endpoint-install.ts` hands the real ones.
import type { DirectFetch } from '../../protocols/verifier-host/direct-fetch.js'
import type { EndpointTransport } from '../../protocols/verifier-host/endpoint-fence.js'
import type { WebFetch } from '../../protocols/verifier-host/egress.js'
import type { TunnelRoute } from '../../protocols/verifier-host/protocol.js'

export interface RowTransportDeps {
  /** A request on `route`: the tunnel's profile session for a tunnel (its failure to be had is the request's), the browser's own requests for none. */
  readonly fetchOn: (route: TunnelRoute | undefined) => WebFetch
  /** This computer's resolver, for the route that leaves from it. */
  readonly resolveHost: (host: string) => Promise<readonly string[]>
  /** Dials an address the fence checked, with TLS verified against the real name: used only where `own` says no proxy applies. */
  readonly directFetch: DirectFetch
  /** Whether no proxy applies to this computer's own requests to `origin`, so the checked address may be dialled. A check that cannot answer says `false`. */
  readonly noProxy: (origin: string) => Promise<boolean>
  /** Whether this computer's own requests leave through the whole-browser tunnel now, whose far end resolves names. */
  readonly ownTunnelled: () => boolean
  /** Whether this computer's own requests leave by a front that decides a name on the integration path now. Left out: they do not. */
  readonly namesCarried?: () => boolean
}

const NEVER_DIRECT: DirectFetch = async () => { throw new Error('a tunnel carries this request, so it is never dialled from this computer') }
const NEVER_RESOLVED = async (): Promise<readonly string[]> => { throw new Error('a tunnel resolves this name at its far end, so it is never resolved on this computer') }

/** The transport to the server at `origin` on the route `route` (a tunnel's kind, or none for this computer's own). */
export function rowTransportOf (deps: RowTransportDeps): (route: TunnelRoute | undefined, origin: string) => Promise<EndpointTransport> {
  return async (route, origin) => {
    if (route !== undefined) return { fetch: deps.fetchOn(route), directFetch: NEVER_DIRECT, resolveHost: NEVER_RESOLVED, direct: false, farEnd: true }
    const tunnelled = deps.ownTunnelled()
    return { fetch: deps.fetchOn(undefined), directFetch: deps.directFetch, resolveHost: deps.resolveHost, direct: !tunnelled && await deps.noProxy(origin), farEnd: tunnelled, ...(deps.namesCarried !== undefined && { frontCarries: deps.namesCarried }) }
  }
}
