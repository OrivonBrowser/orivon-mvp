// Whether a page of a routed app starting a navigation or a window needs the person asked first: the address leaves
// the sessions the app's route covers. Pure; the callers say who started it (a person's own navigation never comes here).

import { originFromUrl } from '../../broker/policy/origin.js'

/** What the decision reads about the world, so it runs without a window or a store. */
export interface LeaveWorld {
  /** Whether the app at `origin` is switched on for the proxy. */
  readonly isRouted: (origin: string) => boolean
  /** Whether `origin` is an installed app, one whose own session serves it from the cache. */
  readonly isInstalledApp: (origin: string) => boolean
  /** The routed app whose own session is `partition`, if any: a document with no web address (`about:blank`, `data:`) still runs as that app. */
  readonly routedOriginOf: (partition: string | undefined) => string | undefined
  /** How a person reads `url` when Orivon's own nodes fetch and serve it (`ipfs://name`, a `.eth` name), or undefined for any other address. No proxy has a say in what those nodes load. */
  readonly servedOrigin: (url: string) => string | undefined
}

/** `app` is the routed origin whose page asks (an installed app, or a website with its tunnel on, which `site` marks); `origin` is what it wants to open. */
export type Leave =
  | { readonly kind: 'website', readonly origin: string, readonly app: string, readonly site?: true }
  | { readonly kind: 'app', readonly origin: string, readonly app: string, readonly site?: true }
  /** A page Orivon loads itself: the person can only open it directly, because the proxy cannot carry what the nodes fetch. */
  | { readonly kind: 'served', readonly origin: string, readonly app: string, readonly site?: true }

/** A page held in a routed session it was opened into (`../shell/held-route.ts`): `origin` is the routed one it came from, and `stays` says an address is loaded in that same session. */
export interface HeldPage {
  readonly origin: string
  readonly stays: (url: string) => boolean
}

/**
 * The routed app the page at `url` in `partition` is: by its address (a `blob:` URL by the origin that made it), and
 * for a document with no web address by the app session it runs in. Undefined for any other page.
 */
export function routedPageOrigin (url: string, partition: string | undefined, world: LeaveWorld): string | undefined {
  const own = originFromUrl(url) ?? (url.startsWith('blob:') ? originFromUrl(url.slice('blob:'.length)) : null)
  if (own !== null) return world.isRouted(own) ? own : undefined
  return world.routedOriginOf(partition)
}

/**
 * What asking is about, or undefined when the open needs no question: the page is not a routed origin's, the address is
 * its own, has no web origin and is not one Orivon serves (`about:blank`, `data:`, `javascript:` stay in the
 * session the page runs in), or is another origin whose tunnel is on (it opens in a session of its own, behind its own front).
 * A loopback address is asked about too: it loads in the shared session, where whatever it then opens is direct.
 */
export function leavesRoute (fromUrl: string, toUrl: string, world: LeaveWorld, fromPartition?: string, held?: HeldPage): Leave | undefined {
  const from = routedPageOrigin(fromUrl, fromPartition, world)
  if (from === undefined) return held === undefined ? undefined : leavesHeld(fromUrl, toUrl, world, held)
  const to = originFromUrl(toUrl)
  if (to === from) return undefined
  const site = world.isInstalledApp(from) ? {} : { site: true } as const
  if (to !== null && world.isRouted(to)) return undefined
  if (to !== null && world.isInstalledApp(to)) return { kind: 'app', origin: to, app: from, ...site }
  const served = world.servedOrigin(toUrl)
  if (served !== undefined) return { kind: 'served', origin: served, app: from, ...site }
  if (to === null) return undefined
  return { kind: 'website', origin: to, app: from, ...site }
}

/** What a held page is asked about: an address Orivon serves, and one that loads in a session other than the page's that is not routed. */
function leavesHeld (fromUrl: string, toUrl: string, world: LeaveWorld, held: HeldPage): Leave | undefined {
  const to = originFromUrl(toUrl)
  if (to !== null && (to === originFromUrl(fromUrl) || world.isRouted(to))) return undefined
  const served = world.servedOrigin(toUrl)
  if (served !== undefined) return { kind: 'served', origin: served, app: held.origin }
  if (to === null || held.stays(toUrl)) return undefined
  return { kind: world.isInstalledApp(to) ? 'app' : 'website', origin: to, app: held.origin }
}
