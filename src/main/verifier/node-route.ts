// Which way the local nodes leave: through the tunnel when the whole browser is on it AND the person asked the
// nodes to follow ("Use tunnel to run network nodes"), or when the whole browser is on it and a proxy of the system's own
// applies (T20: a node that followed no tunnel would then have no way out). Otherwise a node connects directly, whatever the
// tunnel does for the pages, which is what makes pages read from a local node load at a normal speed beside a tunnelled browser.
// What a website on a tunnel of its own may read of the nodes waits on the setting alone (`nodesMayServeTunnelSites`): a proxy
// comes and goes, and a node on the tunnel only for a proxy serves no tunnelled website.
// The setting is supplied once the settings are read; until then the nodes run direct, the setting's default.

import { ownRequestsTunnelled } from '../route/own-requests.js'
import type { TunnelKind } from '../route/route-state.js'
import { defaultTunnelOfBuild } from '../route/tunnel-keys.js'

let followTunnel: () => boolean = () => false
let nodesTunnel: () => TunnelKind = defaultTunnelOfBuild
let systemProxyApplies: () => boolean = () => false
let tunnelHasTarget: (tunnel: TunnelKind) => boolean = () => false

/**
 * `nodesTunnel` is the tunnel the nodes run through when they do: the default one. `systemProxyApplies` says whether a proxy of the system's own applies now, which
 * the nodes follow the tunnel for as the route hub's rule for a network node's host does (`RouteHubOptions.systemProxyApplies`); a node that follows no tunnel then has no
 * way out (T20). `tunnelHasTarget` says whether a tunnel has an address to leave by now (the third-party tunnel as the routes read it, `RouteService.presentTargetOf`); until it is
 * supplied no tunnel has one.
 */
export function configureNodeRoute (options: { followTunnel: () => boolean, nodesTunnel?: () => TunnelKind, systemProxyApplies?: () => boolean, tunnelHasTarget?: (tunnel: TunnelKind) => boolean }): void {
  followTunnel = options.followTunnel
  nodesTunnel = options.nodesTunnel ?? defaultTunnelOfBuild
  systemProxyApplies = options.systemProxyApplies ?? (() => false)
  tunnelHasTarget = options.tunnelHasTarget ?? (() => false)
}

const servingListeners = new Set<() => void>()

/**
 * Hears that whether the nodes serve a tunnel's websites may have changed (`nodesMayServeTunnelSites`): either setting flipped, or the default tunnel moved. What was opened while the nodes served a
 * tunnel, and was allowed to reach them, must not outlive that. Returns how to stop hearing.
 */
export function onNodeServingChanged (listener: () => void): () => void {
  servingListeners.add(listener)
  return () => { servingListeners.delete(listener) }
}

/** Tells every listener of `onNodeServingChanged`: called where the settings that decide it are applied (`tunnelDefaultChanged`). */
export function nodeServingChanged (): void {
  for (const listener of [...servingListeners]) listener()
}

/** Whether the person asked the nodes to go through the tunnel when the browser does. */
export function nodesFollowTunnel (): boolean {
  return followTunnel()
}

/** Whether the answer about a proxy of the system decides the nodes' route now: the whole browser is on the tunnel and the nodes were not asked to follow it, so only a proxy puts them on it. */
export function nodeRouteDecidedBySystem (): boolean {
  return ownRequestsTunnelled() && !followTunnel()
}

/** Whether the person's setting alone puts the nodes on the tunnel: the whole browser is on it and the nodes were asked to follow it. A proxy of the system does not count here. */
function nodesFollowBySetting (): boolean {
  return ownRequestsTunnelled() && followTunnel()
}

/** What puts a node on the tunnel now: the person's setting, or a proxy of the system's own that applies while the whole browser is on the tunnel. Undefined while it runs direct. */
function nodesTunnelCause (): 'the nodes setting' | 'a proxy of the system' | undefined {
  if (!ownRequestsTunnelled()) return undefined
  if (nodesFollowBySetting()) return 'the nodes setting'
  return systemProxyApplies() ? 'a proxy of the system' : undefined
}

/** Whether a node must run through the tunnel now. */
export function nodesRunThroughTunnel (): boolean {
  return nodesTunnelCause() !== undefined
}

/**
 * Whether the nodes may serve a website whose profile is the tunnel `tunnel`: only when the person's setting puts them on that same tunnel. A node that connects directly (the setting off, its
 * default, or the browser not on a tunnel) shows its peers this computer's address and the blocks a site asks for, which the tunnel hides for that website; and a node on
 * another tunnel would read from the exit the nodes use. A node that is on the tunnel only because a proxy of the system applies does not count: the answer is read when the host's
 * config is built and a node fixes its route when it starts, and a proxy that comes or goes between the two would leave a direct node serving a tunnelled website. A website refused
 * here reads through servers that go through its own tunnel where its protocol has them, and is refused where it has none (`tunnel-protocols.ts`). The one rule every reader of the nodes for a
 * tunnelled website asks: a package that reads from a local node consults this and adds no rule of its own.
 */
export function nodesMayServeTunnelSites (tunnel: TunnelKind): boolean {
  return nodesFollowBySetting() && nodesTunnel() === tunnel
}

/**
 * Whether the sources that run as pages may serve a website whose profile is the tunnel `tunnel`: whenever that tunnel has an address to leave by, whatever the whole browser is on. Each call
 * of the load names that tunnel (`route` of `gather-call` and `protocol-call`), so the source's instance on it answers (`route-instances.ts`, started at the first call) and the integration's own host
 * never does; the instance's requests leave by that tunnel and by no other, and a node it reads through is the one on it. A tunnel with no address carries nothing, so nothing is asked of the
 * source and the person is told why. What this does not decide is asked of each row: a row that reaches a node waits on `nodesMayServeTunnelSites`, and a page that listens on a port, or is
 * the tunnel itself, has no instance on a route (`createRouteInstances`), so its call is refused there and never answered by its own host.
 */
export function integrationsMayServeTunnelSites (tunnel: TunnelKind): boolean {
  return tunnelHasTarget(tunnel)
}

/** The line the host's start logs of where the whole browser and the nodes leave (Rule 19): the nodes' route is named with what decided it. */
export function routesLine (tunnelled: boolean): string {
  const cause = nodesTunnelCause()
  return `[verifier] routes: whole browser ${tunnelled ? 'on' : 'off'} the tunnel, nodes ${cause === undefined ? 'direct' : `through it (${cause})`}`
}

/** Logs `routesLine`, each time the host's config is built. */
export function logRoutes (tunnelled: boolean): void {
  console.error(routesLine(tunnelled))
}
