// What the host subsystem publishes as `ctx.integrationHost`: the pool, the starts and the ends of the hosts of installed integrations, and what the rows of tunnels read of them.
import type { Principal } from '../../broker/policy/principal.js'
import type { ControlLimiter } from '../../broker/transport/control-limiter.js'
import type { IntegrationTunnels } from '../route/integration-tunnel-server.js'
import type { AcquireResult, HostPool, HostSpec } from './host-pool.js'
import type { HostProcessAdapter } from './host-process.js'
import type { IntegrationLifetime } from './lifetime-manager.js'
import type { FunctionsOf } from './installed-host-spec.js'
import type { TunnelKind } from '../route/route-state.js'
import type { TunnelConditions } from './tunnel-conditions.js'

/** The pool, and the one way an installed integration's host is started. */
export interface IntegrationHost extends HostPool {
  /**
   * Starts the host of an installed integration, or finds it live; resolves once its document is up. With `route`, the instance on that tunnel's route: its own
   * requests leave by that tunnel, whatever route its offering site has, and it starts at the first call that needs it.
   */
  start: (principal: Principal, route?: TunnelKind) => Promise<AcquireResult>
  /** Starts the host of a page node an install is testing, from the spec it builds, and resolves once its document is up. `end` ends it like any host. */
  startUnderTest: (spec: HostSpec) => Promise<AcquireResult>
  /** Calls `observer` with the principal, the adapter, the route (none for the own host) and the kind of every host the pool forks, before the document is opened. The channel of the host is made there. */
  onFork: (observer: (principal: Principal, adapter: HostProcessAdapter, route: TunnelKind | undefined, kind: HostSpec['kind']) => unknown) => void
  /** How long each host lives and whether the integration behind it is well. */
  readonly lifetime: IntegrationLifetime
  /** Starts the host of every integration given Background execution. Once the channels can be made (the standards' providers are installed), and never rejects. */
  launch: () => Promise<void>
  /** The control budget every door of an integration's host counts against, per principal. The browser's panel of an Account counts against it too, so a panel is metered as its host is. */
  readonly limiter: ControlLimiter
  /** The loopback SOCKS5 server of each tunnel integration that carries something now, over the streams its host opens. */
  readonly tunnels: IntegrationTunnels
  /** How many connections the tunnel integration of `principal` carries now. */
  readonly tunnelConnections: (principal: string) => number
  /** Whether the connections a tunnel integration is asked to open are being refused, and why: what its row says while it is, read when the row's health is asked. */
  readonly tunnelHealth: Pick<TunnelConditions, 'conditionOf' | 'onChange'>
  /** Sets how the functions a standard names for a code are read, which a component's host needs to know what to provide. The standards hand it over: this subsystem never reaches them. */
  functionsFrom: (read: FunctionsOf) => void
  /** Sets where the host of an integration its site brought for itself is read from, when the principal is not an installed one. The on-the-fly service hands it over: this subsystem never reaches it. */
  onTheFlyFrom: (read: (principal: Principal) => HostSpec | null) => void
  /** The removal of an installed integration begins: from here no host and no tunnel server starts for it, though its row is still listed, until `allowStarts`. Counted. */
  refuseStarts: (principal: Principal, why?: string) => void
  /** One removal of the integration is over, because its row is gone or the removal was refused. */
  allowStarts: (principal: Principal) => void
}
