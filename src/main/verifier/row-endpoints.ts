// What a call that serves a row another integration brought is told of that row's server: one `CallRow.endpoint` made for this call, on the call's route and under the integration
// that declared the server (`row-endpoint.ts`). The world is handed in: the transport of a route, whether an integration runs and the meter of its requests, so each rule runs under plain vitest.
import type { Principal } from '../../broker/policy/principal.js'
import type { CallRow } from '../../contracts/index.js'
import type { EndpointTransport } from '../../protocols/verifier-host/endpoint-fence.js'
import type { TunnelRoute } from '../../protocols/verifier-host/protocol.js'
import { rowEndpointOf } from './row-endpoint.js'

/** What a call is for, as far as the server of its row is concerned: the route it travels and the signal that fires when it is no longer wanted. */
export interface RowCall {
  readonly route?: TunnelRoute
  readonly signal: AbortSignal
}

/** The server another integration declared for a row, as `ClaimedRow.endpoint` names it. */
export interface DeclaredEndpoint {
  readonly name: string
  readonly origin: string
  /** The integration that declared the server: its requests are the ones made. */
  readonly principal: Principal
}

export interface RowEndpointWorld {
  readonly transportOf: (route: TunnelRoute | undefined, origin: string) => Promise<EndpointTransport>
  /** Test builds only: a server on this computer is allowed. */
  readonly allowLoopback: () => boolean
  /** Whether the integration `principal` runs now (read at each request). */
  readonly runs: (principal: Principal) => boolean
  /** Counts one request to `principal`; false when it is asked more often than its own requests may be. */
  readonly meter: (principal: Principal) => boolean
}

/** The `endpointOf` a call is told of its row's server with (`protocolRowOf`): the way to the server declared, made for `call`. */
export function rowEndpointsOf (world: RowEndpointWorld): (call: RowCall) => (declared: DeclaredEndpoint) => CallRow['endpoint'] {
  return (call) => (declared) => rowEndpointOf(declared, async () => await world.transportOf(call.route, declared.origin), {
    allowLoopback: world.allowLoopback(),
    signal: call.signal,
    owner: { runs: () => world.runs(declared.principal), meter: () => world.meter(declared.principal) }
  })
}
