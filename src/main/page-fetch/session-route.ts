// How the session an address runs in sends, as the public-read fence needs it (`../route/public-read/read-route.ts`): through a tunnel, whose far end resolves the name, or
// not. The session is the one `partitionForTab` chose, so a tunnel profile is a tunnel and the direct profile is not; the shared session sends as the whole browser does, which is
// how Orivon's own requests that are about no origin leave; any other session (an installed app's own, a local file's) is the tunnel when it is pointed at a front. Pure over the functions it is handed.
import { profileOfPartition } from '../route/site-partition.js'

export type SessionRoute = 'ordinary' | 'tunnel' | 'direct'

/**
 * The route of a request made in the session named `partition` (undefined is the shared one). `ownRoute` is how a request of the browser's own about no origin leaves now
 * (`ownRouteFor`): asked about the address read, it would answer for a tab with a tunnel choice that shows the same address, which is not the session this read is made in.
 * `pointedAtTunnel` says whether the session itself leaves by a tunnel (`RouteController.tunnelOf`): an app that is routed has a session of its own on its own front, which no
 * browser-wide setting says anything of, and one set to go direct while the whole browser is on a tunnel is not on it either.
 */
export function sessionRoute (partition: string | undefined, ownRoute: () => SessionRoute, pointedAtTunnel: () => boolean): SessionRoute {
  if (partition === undefined) return ownRoute()
  const profile = profileOfPartition(partition)
  if (profile === undefined) return pointedAtTunnel() ? 'tunnel' : 'ordinary'
  return profile === 'direct' ? 'direct' : 'tunnel'
}
