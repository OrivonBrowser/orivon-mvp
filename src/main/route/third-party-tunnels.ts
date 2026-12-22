// What the route layer asks of the tunnel integrations, and no more: which ones are on, where the server of each listens, and when that
// may have changed. The registry and the hosts behind it are reached only by the adapter that is handed to `RouteService`
// (`third-party-tunnel-subsystem.ts`), so nothing here knows how an integration is installed or started.

import type { IntegrationTunnelEndpoint } from './integration-tunnel-server.js'
import type { TunnelKind } from './route-state.js'

/** A tunnel integration that is on: who it is, and the name the person reads for it. */
export interface ActiveTunnel {
  /** `integration:<origin>#<declarationId>`. */
  readonly principal: string
  readonly name: string
}

export interface InstalledTunnel extends ActiveTunnel {
  /** Its key (`tunnel-keys.ts`). */
  readonly key: TunnelKind
}

export interface ThirdPartyTunnels {
  /** The tunnel integrations that are on. One that was removed, switched off or turned off by Orivon is not among them. Read at each ask. */
  on: () => readonly InstalledTunnel[]
  /** Where the server of `principal` listens now, starting it if need be. Rejects, in words, when the integration cannot carry traffic. */
  endpoint: (principal: string) => Promise<IntegrationTunnelEndpoint>
  /** Whether the integration of `principal` is still installed, switched off or not. Left out, an integration that is not on reads as removed. */
  installed?: (principal: string) => boolean
  /** Called after anything that can change which integrations are on, or whether one can run. Returns the removal. */
  onChange: (listener: () => void) => () => void
}
