// How the session an address runs in sends, as the public-read fence needs it (`../route/public-read/read-route.ts`): through a tunnel, whose far end resolves the name, or
// not. The session is the one `partitionForTab` chose, so a tunnel profile is a tunnel and the direct profile is not; any other session (the shared one, an installed app's)
// sends as the whole browser does, which is how Orivon's own requests that are about no origin leave. Pure over the function it is handed.
import { profileOfPartition } from '../route/site-partition.js'

export type SessionRoute = 'ordinary' | 'tunnel' | 'direct'

/**
 * The route of a request made in the session named `partition` (undefined is the shared one). `ownRoute` is how a request of the browser's own about no origin leaves now
 * (`ownRouteFor`): asked about the address read, it would answer for a tab with a tunnel choice that shows the same address, which is not the session this read is made in.
 */
export function sessionRoute (partition: string | undefined, ownRoute: () => SessionRoute): SessionRoute {
  const profile = profileOfPartition(partition)
  if (profile === undefined) return ownRoute()
  return profile === 'direct' ? 'direct' : 'tunnel'
}
