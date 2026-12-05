// Which way the local nodes (IPFS, Swarm) leave: through the tunnel only when the whole browser is on it AND the person
// asked the nodes to follow ("Use tunnel to run network nodes"). Otherwise a node connects directly, whatever the tunnel
// does for the pages, which is what makes IPFS and Swarm pages load at a normal speed beside a tunnelled browser.
// The setting is supplied once the settings are read; until then the nodes run direct, the setting's default.

import { ownRequestsTunnelled } from '../route/own-requests.js'
import type { TunnelKind } from '../route/route-state.js'
import { systemProxyFor } from '../route/system-proxy.js'

let followTunnel: () => boolean = () => false
let nodesTunnel: () => TunnelKind = () => 'nym'

/** `nodesTunnel` is the tunnel the nodes run through when they do: the default one. */
export function configureNodeRoute (options: { followTunnel: () => boolean, nodesTunnel?: () => TunnelKind }): void {
  followTunnel = options.followTunnel
  nodesTunnel = options.nodesTunnel ?? (() => 'nym')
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

/** Whether a node must run through the tunnel now. */
export function nodesRunThroughTunnel (): boolean {
  return ownRequestsTunnelled() && followTunnel()
}

/**
 * Whether the nodes may serve a website whose profile is the tunnel `tunnel`: only when they run through that same tunnel. A node that connects directly (the setting off, its
 * default, or the browser not on a tunnel) shows its peers this computer's address and the blocks a site asks for, which the tunnel hides for that website; and a node on
 * another tunnel would read from the exit the nodes use. A website refused here reads IPFS through gateways that go through its own tunnel, and Swarm is refused
 * (`tunnel-protocols.ts`, `ipfs-keep.ts`). The one rule every reader of the nodes for a tunnelled website asks: a package that reads `ipfs://` or `bzz://` consults this and adds no rule of its own.
 */
export function nodesMayServeTunnelSites (tunnel: TunnelKind): boolean {
  return nodesRunThroughTunnel() && nodesTunnel() === tunnel
}

/**
 * Whether the sources that run as pages may serve a website whose profile is the tunnel `tunnel`: their requests leave by the route of the whole browser,
 * so only while the whole browser is on that same tunnel. A website on a tunnel of its own is otherwise read through a source whose network sees what the tunnel hides.
 */
export function integrationsMayServeTunnelSites (tunnel: TunnelKind): boolean {
  return ownRequestsTunnelled() && nodesTunnel() === tunnel
}

/**
 * Whether the Ethereum light client runs outside the tunnel: the person left "Use tunnel to run network nodes" off, and, while the
 * whole browser is on the tunnel, no proxy of the system's own applies (a proxy the person set must keep carrying what leaves, T20;
 * the light client then follows the tunnel, as it does with the setting on).
 */
export async function ethereumOutsideTunnel (tunnelled: boolean): Promise<boolean> {
  const outside = await lightClientOutside(tunnelled)
  console.error(`[verifier] routes: whole browser ${tunnelled ? 'on' : 'off'} the tunnel, light client ${tunnelled ? (outside ? 'outside it' : 'through it') : 'direct'}, nodes ${nodesRunThroughTunnel() ? 'through it' : 'direct'}`)
  return outside
}

async function lightClientOutside (tunnelled: boolean): Promise<boolean> {
  if (followTunnel()) return false
  if (!tunnelled) return true
  try {
    return (await systemProxyFor('https://example.com/')).trim() === 'DIRECT'
  } catch {
    return false
  }
}
