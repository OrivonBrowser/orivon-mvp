// How the session an address runs in sends, as the public-read fence needs it (`../route/public-read/read-route.ts`): through a tunnel, whose far end resolves the name, or
// not. The session is the one `partitionForTab` chose, so a tunnel profile is a tunnel and the direct profile is not; any other session (the shared one, an installed app's)
// sends as Orivon's own requests about its origin do. Pure over the function it is handed.
import { profileOfPartition } from '../route/site-partition.js'

export type SessionRoute = 'ordinary' | 'tunnel' | 'direct'

/**
 * The route of a request made in the session named `partition` (undefined is the shared one) for the website or app at `origin`. `ownRoute` is how a request of the browser's
 * own about an origin leaves now (`ownRouteFor`).
 */
export function sessionRoute (partition: string | undefined, origin: string, ownRoute: (origin: string) => SessionRoute): SessionRoute {
  const profile = profileOfPartition(partition)
  if (profile === undefined) return ownRoute(origin)
  return profile === 'direct' ? 'direct' : 'tunnel'
}
