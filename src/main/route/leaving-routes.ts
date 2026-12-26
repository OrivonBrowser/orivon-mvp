// What the shell asks of the routes when a routed app's page opens an address outside the app's own sessions: whether to
// ask, a session to open the page in "through my tunnel", and the app switch for "use my tunnel for this app too". Main
// supplies it once, as `lookup-session.ts` does; a caller asks per open, so a switch flipped meanwhile is followed.

import { leavesRoute, routedPageOrigin } from './leave-decision.js'
import type { HeldPage, Leave, LeaveWorld } from './leave-decision.js'
import type { TunnelKind } from './route-state.js'
import type { RouteSwitch } from './route-switch.js'
import type { TemporaryRoutes } from './temporary-routes.js'

export interface LeavingRoutes {
  readonly world: LeaveWorld
  readonly temporary: Pick<TemporaryRoutes, 'open' | 'owns' | 'isLive'>
  readonly routeSwitch: Pick<RouteSwitch, 'blockedFor' | 'choose'>
  /** The tunnel an origin goes through now, undefined when it is not routed. */
  readonly kindOf: (origin: string) => TunnelKind | undefined
  /** The tunnel everything with no choice of its own goes through. */
  readonly defaultKind: () => TunnelKind
}

let source: LeavingRoutes | undefined

/** The origin whose page each temporary session was made for, by partition name. */
const openers = new Map<string, string>()

/** Called once at start by whoever owns the routes. */
export function setLeavingRoutes (next: LeavingRoutes | undefined): void {
  source = next
}

/** Whether the page at `url` in `partition` is a routed app's: the cheap question every navigation of every tab asks first. */
export function isRoutedPage (url: string, partition: string | undefined): boolean {
  return source !== undefined && routedPageOrigin(url, partition, source.world) !== undefined
}

/** The routed origin the page at `url` in `partition` is, if it is one. */
export function routedOriginOfPage (url: string, partition: string | undefined): string | undefined {
  return source === undefined ? undefined : routedPageOrigin(url, partition, source.world)
}

/** The origin whose page the temporary session named `partition` was made for. */
export function temporaryOpenerOf (partition: string | undefined): string | undefined {
  return partition === undefined ? undefined : openers.get(partition)
}

/** What asking is about when the page at `fromUrl` (in `partition`) opens `toUrl`, or undefined when nothing needs asking (including a browser with no routes). */
export function leaveFor (fromUrl: string, toUrl: string, partition?: string, held?: HeldPage): Leave | undefined {
  return source === undefined ? undefined : leavesRoute(fromUrl, toUrl, source.world, partition, held)
}

/** A new in-memory session behind a front of its own, leaving by the tunnel the opening page's origin `from` goes through, as the partition a tab is made in. */
export async function openTemporaryRoute (from: string): Promise<string> {
  if (source === undefined) throw new Error('no routes are running')
  const partition = await source.temporary.open(source.kindOf(from) ?? source.defaultKind())
  // A session that has ended takes its entry with it, so the list holds no more than the sessions alive.
  for (const earlier of openers.keys()) if (!source.temporary.isLive(earlier)) openers.delete(earlier)
  openers.set(partition, from)
  return partition
}

/** The tunnel the routed origin `from` goes through, else the one everything with no choice of its own does. */
export function tunnelOfOrigin (from: string): TunnelKind | undefined {
  return source === undefined ? undefined : source.kindOf(from) ?? source.defaultKind()
}

/** Whether `session` is a temporary routed one. */
export function isTemporaryRouteSession (session: object | undefined): boolean {
  return source?.temporary.owns(session) === true
}

/** Whether `partition` names a temporary routed session that is still alive. */
export function isTemporaryRoutePartitionLive (partition: string | undefined): boolean {
  return partition !== undefined && source?.temporary.isLive(partition) === true
}

/** Sends the app `origin` through the tunnel the opening page's origin `from` goes through, as its menu does. False when it cannot be (no address for that tunnel, or its files are not held here). */
export async function routeAppToo (origin: string, from: string): Promise<boolean> {
  if (source === undefined) return false
  const kind = source.kindOf(from) ?? source.defaultKind()
  if (source.routeSwitch.blockedFor(origin, kind) !== undefined) return false
  await source.routeSwitch.choose(origin, kind)
  return true
}
