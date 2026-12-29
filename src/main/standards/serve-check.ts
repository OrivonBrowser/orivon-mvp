// Whom a hosted integration may answer, and on which route: the site or app a call serves is looked at as well as the integration that asks.

import { fail } from '../../broker/errors.js'
import type { TunnelKind } from '../route/route-state.js'
import { originOf } from './builtin-providers/environment.js'
import type { BuiltinEnvironment } from './builtin-providers/environment.js'
import type { ServedParties } from './standard-router.js'

export interface ServeCheckDeps extends Pick<BuiltinEnvironment, 'routedApp'> {
  /** The tunnel the website at `origin` has of its own, if it has one. */
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /**
   * The tunnel the integration's own host leaves by on the person's setting, and for a row that is not a node only while its site's own entry agrees, or undefined when it leaves directly (`RouteHub.hostKindBySetting`): a
   * route that a proxy of the system moves is never counted on.
   */
  readonly ownTunnel: () => TunnelKind | undefined
  /**
   * Whether a call that serves a website on `tunnel` must be answered by an instance of the host on that tunnel's route even while the own host leaves by it: the
   * own host's loopback is open and an instance's is gated, so a declaration that reaches a program on this computer is not served by its own host for a website
   * whose tunnel the nodes do not serve. Left out, the own host answers whenever it leaves by the tunnel.
   */
  readonly mustBeGated?: (tunnel: TunnelKind) => boolean
  /**
   * For a principal that is the host of a network node: the tunnel its sockets leave by on the person's setting for nodes (`RouteHub.hostKindBySetting`), none when they leave directly; undefined when the principal
   * is not a node. A node's route is that setting, never an entry of its site, which a packaged node has none of.
   */
  readonly nodeRoute?: (principal: string) => { readonly tunnel: TunnelKind | undefined } | undefined
}

const refuse = (): never => { throw fail('unavailable', 'no provider can answer this call now') }

/**
 * Says which host answers a call: undefined for the integration's own host, or the tunnel whose instance of the host must, because the call serves a website
 * on a tunnel of its own (or in a tab with a tunnel choice, or a name walked in a tunnel's profile) that the own host's requests do not leave by, or whose
 * tunnel the own host leaves by but `mustBeGated` says its loopback may not be open for. Throws
 * `unavailable` when no host can answer: a call that serves an app the person routed through a tunnel, since the integration would leave by its own route
 * and not the app's, or two parties on two tunnels, which one instance cannot serve. A party with no origin, such as the browser's own payments, is not looked
 * at. A chain that serves the load of a website in a tunnel's profile (`parties.tunnel`) is held to that tunnel as a call the website itself made is.
 */
export function serveRoute (deps: ServeCheckDeps, parties: ServedParties): TunnelKind | undefined {
  const tunnel = servedTunnel(deps, parties)
  if (tunnel === undefined) return undefined
  return tunnel === deps.ownTunnel() && deps.mustBeGated?.(tunnel) !== true ? undefined : tunnel
}

/**
 * The tunnel a call serves: the one its parties are on (their entries, a tab's choice, a walk's profile), or undefined when none is. Throws as `serveRoute` does. A call a network node's host makes on its own
 * behalf, with no call it serves, serves the node itself: its tunnel is the route of the nodes setting, not an entry of the node's site, so a callee answers it on that route. A call made inside it, at any hop
 * (`onBehalfOf` is the node that asked first), serves that node the same way, so every callee of the chain answers on the route the first node leaves by, unless the call carries a tunnel of its own, which a node's host puts on
 * its own-behalf call itself (`ChannelDeps.nodeRoute`) so that the providers that read by the call's tunnel see it too. A node at the root of a chain is never looked at by its site's entry, with a tunnel carried or not.
 */
export function servedTunnel (deps: Omit<ServeCheckDeps, 'ownTunnel'>, parties: ServedParties): TunnelKind | undefined {
  const tunnels = new Set<TunnelKind>()
  if (parties.tunnel !== undefined) tunnels.add(parties.tunnel)
  const root = parties.onBehalfOf ?? parties.caller
  const node = deps.nodeRoute?.(root)
  if (parties.tunnel === undefined && node?.tunnel !== undefined) tunnels.add(node.tunnel)
  const look = (origin: string | undefined, byEntry = true): void => {
    if (origin === undefined) return
    if (deps.routedApp(origin)) refuse()
    const tunnel = byEntry ? deps.siteTunnel(origin) : undefined
    if (tunnel !== undefined) tunnels.add(tunnel)
  }
  look(originOf(parties.caller), node === undefined || root !== parties.caller)
  if (parties.onBehalfOf !== undefined) look(originOf(parties.onBehalfOf), node === undefined)
  if (tunnels.size > 1) return refuse()
  const [tunnel] = tunnels
  return tunnel
}
