// What the route layer asks of the tunnel integrations, and no more: which one is active, where its server listens, and when that
// may have changed. The registry and the hosts behind it are reached only by the adapter that is handed to `RouteService`
// (`third-party-tunnel-subsystem.ts`), so nothing here knows how an integration is installed or started.

import type { IntegrationTunnelEndpoint } from './integration-tunnel-server.js'

/** The tunnel integration the person made active: who it is, and the name they read for it. */
export interface ActiveTunnel {
  /** `integration:<origin>#<declarationId>`. */
  readonly principal: string
  readonly name: string
}

export interface ThirdPartyTunnels {
  /** The active tunnel integration, or undefined when the person has none (it was removed, switched off or turned off by Orivon). Read at each ask. */
  active: () => ActiveTunnel | undefined
  /** Where the server of `principal` listens now, starting it if need be. Rejects, in words, when the integration cannot carry traffic. */
  endpoint: (principal: string) => Promise<IntegrationTunnelEndpoint>
  /** Whether the integration of `principal` is still installed, switched off or not. Left out, an integration that is no longer active reads as removed. */
  installed?: (principal: string) => boolean
  /** Called after anything that can change which integration is active, or whether it can run. Returns the removal. */
  onChange: (listener: () => void) => () => void
}
