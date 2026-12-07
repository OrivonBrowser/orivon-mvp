// Which origins (installed apps and websites alike) go through the proxy, and what each needs running for it: its
// route (read by the broker and the loader), its loopback front (read by Chromium) and its health (read by the Settings
// page and the site-info popover). Electron-free. A routed origin with no proxy set gets a route that refuses: it never
// falls back to a direct one. When the store cannot say what the person set, every origin goes through the default tunnel, or through Nym when that has no address.

import type { Route, RouteFor, RouteProvider } from '../../broker/route/provider.js'
import { createSocks5Provider, isolationCredentials } from '../../broker/route/socks5.js'
import { createRouteFor } from '../../broker/route/table.js'
import type { RouteTarget } from '../../broker/route/table.js'
import { startRouteFront } from './front.js'
import type { RouteFront } from './front.js'
import { createHostHold, HELD_ROUTE } from './host-hold.js'
import type { RouteStore } from './route-store.js'
import type { TunnelIntegration } from './tunnel-integration.js'
import { tunnelStateOf } from './route-state.js'
import type { TunnelKind } from './route-state.js'
import { integrationIdentityKey, integrationOf } from './integration-identity.js'
import { answeredRoutes } from './answered-routes.js'
import { answering, nodeRouteNoter, REFUSING_PROVIDER, REFUSING_ROUTE, resolvingByRoute, tracked } from './route-providers.js'
import { noteTunnelAnswered } from './tunnel-answered.js'
import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'
import { kindOfProfile, profileOf } from './site-partition.js'
import type { Profile } from './site-partition.js'

/** `switch`: the origin's routing changed (its own entry, or the default it follows), `proxy`: the tunnel changed. */
export type RouteChangeCause = 'switch' | 'proxy'

/**
 * The key of the shared tunnel identity: the one front and route every session that belongs to no origin of its own
 * shares (the default session, the shell's own, a local file's), on while the browser-wide setting is. Never an origin
 * a page can have, so no website or app can be mistaken for it.
 */
export const SHARED_ORIGIN = 'orivon-shared-tunnel'
/** The identity of Nym's profile: one front and one set of tunnel credentials for every website whose entry is Nym. Always on. */
export const NYM_PROFILE_ORIGIN = 'orivon-tunnel-profile'
/** The identity of the proxy's profile: the same for every website whose entry is the person's proxy. Always on. */
export const PROXY_PROFILE_ORIGIN = 'orivon-proxy-profile'
/** The identity of the third-party tunnel's profile: the same for every website whose entry is the active tunnel integration. Always on. */
export const THIRD_PARTY_PROFILE_ORIGIN = 'orivon-third-party-tunnel-profile'
/** The identity of the direct profile: never routed, so its session is never pointed at a front. */
export const DIRECT_PROFILE_ORIGIN = 'orivon-direct-profile'

const PROFILE_ORIGINS: Readonly<Record<Profile, string>> = { nym: NYM_PROFILE_ORIGIN, socks5: PROXY_PROFILE_ORIGIN, integration: THIRD_PARTY_PROFILE_ORIGIN, direct: DIRECT_PROFILE_ORIGIN }
const PROFILE_ORIGIN_SET: ReadonlySet<string> = new Set(Object.values(PROFILE_ORIGINS))
/** The route a front asks the name chain on: a tunnel profile, or `undefined`, the verifier host's own road. */
export interface FrontAskRoute {
  readonly route: TunnelKind | undefined
}

/**
 * The route the front of `identity` asks the name chain on, which is also the route its decisions are filed under (`NAME_ROUTER.record`) and the one the certificate check reads for
 * the sessions that front carries. This is the one place that says it: the fronts are made with it, and the check asks the hub for it (`RouteHub.askRouteOf`), never the controller's
 * `tunnelOf`, which names the tunnel a session is pointed through and is another thing.
 *
 * - A tunnel profile's front asks on its tunnel.
 * - The shared identity's front asks on the host's own road (`route: undefined`), whichever tunnel the whole browser is on: while the whole browser is on a tunnel that tunnel is the
 *   host's own road, and the sessions it carries are the ones a page of the default session mounts a name on.
 * - A front that carries no host on the integration path (an app's, the direct profile's, which is never routed) asks nothing and files nothing: undefined.
 */
export function askRouteOfIdentity (identity: string): FrontAskRoute | undefined {
  if (identity === SHARED_ORIGIN) return { route: undefined }
  if (identity === DIRECT_PROFILE_ORIGIN) return undefined
  const profile = (Object.keys(PROFILE_ORIGINS) as Profile[]).find((candidate) => PROFILE_ORIGINS[candidate] === identity)
  return profile === undefined ? undefined : { route: kindOfProfile(profile) }
}

/**
 * The route whose latch the first byte back through the front of `identity` answers: a tunnel profile's tunnel, or the whole browser's while the shared identity's front carries
 * it. A front of an app or of an integration answers nobody's wait.
 */
export function answeredRouteOf (identity: string): AnsweredRoute | undefined {
  if (identity === SHARED_ORIGIN) return 'browser'
  return PROFILE_ORIGIN_SET.has(identity) ? askRouteOfIdentity(identity)?.route : undefined
}

/** The identity a profile's session is prepared under. */
export function profileOrigin (profile: Profile): string {
  return PROFILE_ORIGINS[profile]
}

/**
 * The tunnel every website takes while the tunnel settings cannot be read: the one whose profile the hub gives any website then,
 * which no entry can change. Undefined while the settings can be read.
 */
export function unreadableTunnel (hub: Pick<RouteHub, 'unreadable' | 'profileFor'>): TunnelKind | undefined {
  if (!hub.unreadable()) return undefined
  const profile = hub.profileFor(SHARED_ORIGIN)
  return profile === undefined ? undefined : kindOfProfile(profile)
}

/** What the Settings page and the popover say about an app's route: `idle` is a route nothing has used yet. */
export type RouteState = 'off' | 'no-proxy' | 'idle' | 'ok' | 'down'

export interface RouteHubOptions {
  readonly store: RouteStore
  /** Where traffic of the tunnel `kind` leaves now (Nym's target, or the proxy address saved), read on every use; undefined for the proxy when no address is set. */
  readonly targetOf: (kind: TunnelKind) => RouteTarget | undefined
  /** The tunnel everything with no choice of its own goes through (the whole browser while it is on a tunnel, an unreadable list). Nym when left out. */
  readonly defaultKind?: () => TunnelKind
  /** Whether the whole browser goes through the tunnel unless an origin says otherwise: the default an origin with no entry follows. */
  readonly everywhere?: () => boolean
  /** Whether `origin` is an installed app, which has an identity of its own; any other origin is a website, which shares one (the tunnel profile's, or the shared one). Every origin is an app when this is left out. */
  readonly isApp?: (origin: string) => boolean
  /** The apps installed on this computer, asked when the proxy changes while the store cannot say what was set or the browser-wide setting is on, and when that setting changes, so their sessions are pointed again. */
  readonly installed?: () => readonly string[]
  /** The secret of the profile the SOCKS5 user names are made under, kept across runs. Without it the names last as long as the run. */
  readonly isolationSecret?: Uint8Array
  /** Builds the provider for one app and proxy where the proxy is not a SOCKS5 address (Nym); undefined falls back to SOCKS5 with a distinct username and password per app. */
  readonly providerFor?: (key: string, target: RouteTarget) => RouteProvider | undefined
  /** The DNS-over-HTTPS endpoints a route with no name resolution of its own (a SOCKS5 proxy) looks a name up through, over the route (`resolvingByRoute`), for the host of a network node (`nodeHost`) alone; left out, such a route resolves nothing. */
  readonly lookupEndpoints?: readonly string[]
  /**
   * The integration (`integration:<origin>#<declarationId>`) that provides the tunnel `kind` now, or undefined: only the third-party
   * tunnel has one, the active tunnel integration. An integration whose own route is that tunnel leaves directly: it is the tunnel,
   * and a route through itself would loop. Matched against the exact principal, so a sibling declaration or an integration active
   * for another site is never exempt. Left out, none is, and an origin that picked the third-party tunnel goes through the built-in one.
   */
  readonly activeTunnelPrincipal?: (kind: TunnelKind) => string | undefined
  /**
   * Whether it is not yet known if a tunnel integration is active (the registry is still starting). An origin that chose the
   * third-party tunnel then waits on it: its route refuses, and does not go through the built-in tunnel, which the person did not
   * choose for it. Left out, it is known.
   */
  readonly thirdPartyPending?: () => boolean
  /**
   * Opens a host on the integration path through the tunnel a front leaves by, for the fronts of the shared identity and of the tunnel profiles: the sessions
   * the verifier can answer for, since a name's answer does not depend on which app asks. An app's front, and a temporary session's, never get it: they are given
   * no route to ask the chain on, so they refuse these hosts as they refuse every name the verifier serves. Left out, no front carries one.
   */
  readonly integrationOpen?: TunnelIntegration
  /**
   * Whether the host of the integration `principal` is a network node, which the person's setting for nodes decides the route of, whatever route its offering
   * site has (`nodesFollow`). The registry says what an integration is (its declared type), never an id or a package. Left out, none is.
   */
  readonly nodeHost?: (principal: string) => boolean
  /** Whether the person asked the network nodes to follow the tunnel the whole browser is on (`network.tunnel.nodes`), read on every use. Off when left out. */
  readonly nodesFollow?: () => boolean
  /**
   * Whether a proxy of the system's own applies to this computer's connections, read on every use and never waited for. A network node's host leaves by the
   * tunnel the whole browser is on while one does, whatever `nodesFollow` says: the broker refuses a connection that would go around the proxy (T20), so a host
   * with no route could reach nothing. Off when left out.
   */
  readonly systemProxyApplies?: () => boolean
  /** Where a network node's host leaves by, and why, said each time it changes: what a report shows of a node that reaches nothing (Rule 19). Silent when left out. */
  readonly note?: (line: string) => void
}

export interface RouteHub {
  /** For `CreateBrokerOptions.routeFor` and the loader's reach path. */
  readonly routeFor: RouteFor
  isRouted: (origin: string) => boolean
  /** Whether `origin` is an installed app, which has an identity of its own; any other origin is a website. */
  isApp: (origin: string) => boolean
  /** The tunnel the traffic of `origin` goes through now, or undefined when it is not routed. */
  kindOf: (origin: string) => TunnelKind | undefined
  /**
   * The tunnel the requests of the host of the integration `principal` leave by now, or undefined when they leave directly. A network node's follow the person's
   * setting for nodes, or a proxy of the system's own that applies (the default tunnel while the whole browser is on it and the nodes follow it or a proxy applies, else
   * direct); any other integration goes where its offering origin goes (`kindOf`).
   */
  hostKindOf: (principal: string) => TunnelKind | undefined
  /**
   * The tunnel the host of the integration `principal` leaves by on the person's settings alone: `hostKindOf` for any integration but a network node that leaves by the tunnel only
   * because a proxy of the system applies, which this says leaves directly. The answer about the proxy comes and goes, and a call that serves a website on a tunnel of its own
   * must not count on a route it moves: it is answered by an instance on that tunnel's route (`routeVia`) unless this says the own host leaves by that tunnel.
   */
  hostKindBySetting: (principal: string) => TunnelKind | undefined
  /**
   * Refuses every connection the hosts `match` names open until the returned release is called, and a hold released twice is released once. A host that is answering a call goes on with the route its next connection reads,
   * so when a setting or an entry moves that route the hosts that hold a call for a tunnel are ended, and nothing the hosts that moved open leaves meanwhile, by the new route or any other.
   */
  holdHosts: (match: (principal: string) => boolean) => () => void
  /**
   * For `CreateBrokerOptions.routeFor` of a host instance that runs on the route of `kind`: the integration it runs for goes through that tunnel, whatever route its
   * offering site has, signing in as itself. Refuses for anything but an integration principal, and never falls back to a direct route: a tunnel with no address refuses.
   */
  routeVia: (kind: TunnelKind) => RouteFor
  /** The route the front that carries `origin`'s requests asks the name chain on, and files its decisions under (`askRouteOfIdentity`); undefined for an origin whose front carries no host on the integration path. */
  askRouteOf: (origin: string) => FrontAskRoute | undefined
  /** The tunnels something goes through now: the default one while the whole browser is on a tunnel or the list cannot be read, and the ones origins have an entry for. */
  kindsInUse: () => TunnelKind[]
  /** The profile a website at `origin` runs in: the one its entry names, or the default tunnel's profile while the store cannot be read. Undefined for a website that follows the default session, and for an app. */
  profileFor: (origin: string) => Profile | undefined
  /** Whether the list of tunnel settings could not be read, so that every origin counts as routed while a tunnel is set. */
  unreadable: () => boolean
  state: (origin: string) => RouteState
  /** The app's front, started on first use. Rejects for an app that is not routed. */
  front: (origin: string) => Promise<RouteFront>
  /** The credentials the front listening on `port` expects, for the proxy challenge Chromium answers through the app. */
  credentialsForPort: (port: number) => { readonly username: string, readonly password: string } | undefined
  /**
   * Call when what carries the tunnel `kind` moved under its route (the proxy's address, the endpoint its own host listens at, the level its connections are made at): whatever answered through the tunnel
   * was the tunnel as it was, so the routes it carries (`AnsweredRoutes.carriedBy`) are forgotten and the next load through them waits for a first answer again. Drops no connection and tells no origin.
   */
  carrierMoved: (kind: TunnelKind) => void
  /** Call when the proxy address saved in the settings changed: every origin that goes through the proxy drops its connections and is told, and what answered through the proxy is forgotten. */
  addressChanged: () => void
  /** Call when the default tunnel changed from `previous`: the shared identity and every origin with no entry of its own move to the new tunnel. */
  defaultKindChanged: (previous: TunnelKind) => void
  /** Call when the browser-wide setting changed from `previous`: every origin that follows the default changes with it, and a website with an entry of its own may no longer differ from the default. */
  everywhereChanged: (previous: boolean) => void
  /** Whether the browser-wide setting is on now. */
  isEverywhere: () => boolean
  /** Ends every tunnel the app has through its front. */
  closeTunnels: (origin: string) => void
  /** Called when an origin's route was switched on, off or to the other tunnel, and for every origin that goes through the proxy when its address changed. */
  onChange: (listener: (origin: string, routed: boolean, cause: RouteChangeCause) => void) => () => void
  /**
   * The active tunnel integration changed, or went: every origin that chose the third-party tunnel, by an entry or by the default as it
   * was (`previousDefault`) or is, drops its connections and is told its route moved, and what answered through that tunnel is forgotten. Nothing is rewritten.
   */
  integrationChanged: (previousDefault?: TunnelKind) => void
  /** Resolves when the fronts of switched-off apps have stopped. */
  settled: () => Promise<void>
  dispose: () => Promise<void>
}

export function createRouteHub (options: RouteHubOptions): RouteHub {
  const { store } = options
  const everywhere = options.everywhere ?? (() => false)
  const defaultKind = options.defaultKind ?? ((): TunnelKind => 'nym')
  const credentials = isolationCredentials(undefined, options.isolationSecret)
  const health = new Map<string, 'ok' | 'down'>()
  const fronts = new Map<string, Promise<RouteFront>>()
  /** The fronts that are listening, which is what a challenge's port can name. */
  const started = new Map<string, RouteFront>()
  const stopping = new Set<Promise<void>>()
  const listeners = new Set<(origin: string, routed: boolean, cause: RouteChangeCause) => void>()
  const emit = (origin: string, routed: boolean, cause: RouteChangeCause): void => { for (const listener of [...listeners]) listener(origin, routed, cause) }

  const isApp = options.isApp ?? (() => true)
  const lookupEndpoints = options.lookupEndpoints ?? []
  const build = (key: string, target: RouteTarget): RouteProvider => options.providerFor?.(key, target) ?? createSocks5Provider({ host: target.host, port: target.port, credentials: credentials(key) })
  /**
   * An unreadable list is not "nothing routed", and does not say which tunnel an origin picked: every origin goes through the default
   * tunnel when it has an address, else through Nym, which refuses when it is switched off. Never undefined, never direct.
   */
  const unreadableKind = (fallback: TunnelKind): TunnelKind => options.targetOf(fallback) !== undefined ? fallback : 'nym'
  /** The tunnel `origin` goes through when the default tunnel is `fallback` and the whole browser is `onEverywhere`, or undefined when it is not routed. */
  const chosenKind = (origin: string, fallback: TunnelKind, onEverywhere: boolean): TunnelKind | undefined => {
    if (origin === NYM_PROFILE_ORIGIN) return 'nym'
    if (origin === PROXY_PROFILE_ORIGIN) return 'socks5'
    if (origin === THIRD_PARTY_PROFILE_ORIGIN) return 'integration'
    if (origin === DIRECT_PROFILE_ORIGIN) return undefined
    // The shared identity follows the browser-wide setting alone: an unreadable list puts every website in a tunnel profile, but Orivon's own requests do not change with it.
    if (origin === SHARED_ORIGIN) return onEverywhere ? fallback : undefined
    if (store.unreadable()) return unreadableKind(fallback)
    const state = tunnelStateOf(store.stateOf(origin), onEverywhere, fallback)
    return state === 'off' ? undefined : state
  }
  /**
   * The built-in tunnel that carries what chose the third-party tunnel while none is active (it was removed, or switched off): the
   * default tunnel when that is a built-in one with an address, else Nym. Never undefined and never direct, so a site's choice
   * is not lost and nothing leaves unprotected for a moment.
   */
  const builtInKind = (fallback: TunnelKind = defaultKind()): TunnelKind => fallback !== 'integration' && options.targetOf(fallback) !== undefined ? fallback : 'nym'
  /** Whether the third-party tunnel is carried by an integration now, or will be as soon as the registry says which. */
  const integrationActive = (): boolean => options.activeTunnelPrincipal?.('integration') !== undefined || options.thirdPartyPending?.() === true
  /** `kind` as it is carried now: the third-party tunnel is the integration while one is active, else the built-in tunnel. */
  const present = (kind: TunnelKind | undefined, fallback: TunnelKind = defaultKind()): TunnelKind | undefined => kind === 'integration' && !integrationActive() ? builtInKind(fallback) : kind
  const kindWith = (origin: string, fallback: TunnelKind, onEverywhere: boolean): TunnelKind | undefined => present(chosenKind(origin, fallback, onEverywhere), fallback)
  /** The third-party profile's origin while something uses it: a front of its own, or a site whose entry is the third-party tunnel. */
  const thirdPartyProfile = (): string[] => fronts.has(THIRD_PARTY_PROFILE_ORIGIN) || store.entries().some(([, entry]) => entry === 'integration') ? [THIRD_PARTY_PROFILE_ORIGIN] : []
  const kindOf = (origin: string): TunnelKind | undefined => kindWith(origin, defaultKind(), everywhere())
  const routed = (origin: string): boolean => kindOf(origin) !== undefined
  /** Where `origin`'s traffic leaves now, or undefined when it is not routed or its tunnel has no address. */
  const targetFor = (origin: string): RouteTarget | undefined => {
    const kind = kindOf(origin)
    return kind === undefined ? undefined : options.targetOf(kind)
  }
  /** Whose front and credentials carry `origin`'s traffic: an app its own; a website whose entry is a tunnel that tunnel's profile's, which every such website shares; any other website the shared one. */
  const identityOf = (origin: string): string => {
    if (origin === SHARED_ORIGIN || PROFILE_ORIGIN_SET.has(origin) || isApp(origin)) return origin
    if (store.unreadable()) return profileOrigin(unreadableKind(defaultKind()))
    const entry = store.stateOf(origin)
    if (entry !== undefined && entry !== 'off') return profileOrigin(entry)
    return entry === undefined && everywhere() ? SHARED_ORIGIN : origin
  }
  const table = createRouteFor({
    targetFor,
    providerFor: (key, target) => tracked(health, key, build(key, target))
  })
  /**
   * An integration goes where its offering origin goes (whether it is routed, and through which tunnel), but signs in as itself,
   * so its connections never share a circuit or a log line with its site's tabs, the shared identity or another declaration.
   * It is keyed by the principal, never read as an origin: `identityOf` would file it under the shared identity or its site's.
   */
  const hostTable = (targetOfIntegration: (principal: string) => RouteTarget | undefined, answers: (principal: string) => readonly AnsweredRoute[]): RouteFor => createRouteFor({
    targetFor: targetOfIntegration,
    providerFor: (principal, target) => {
      const integration = integrationOf(principal)
      if (integration === undefined) return REFUSING_PROVIDER
      const identity = integrationIdentityKey(integration)
      const provider = answering(tracked(health, identity, build(identity, target)), () => { for (const route of answers(principal)) noteTunnelAnswered(route) })
      // Only a network node looks a name up over the route: an app, a website or any other integration is refused it, so none tells a DNS-over-HTTPS server the person did not choose which names it asks for.
      return options.nodeHost?.(principal) === true ? resolvingByRoute(provider, lookupEndpoints) : provider
    }
  })
  // An integration's host dials through the route's provider with no front between, so the first byte of what it is answered is seen at the provider, for the routes `answeredBy` says.
  const { answeredBy, carriedBy, forget: forgetAnswered } = answeredRoutes({ everywhere, browserKind: () => present(defaultKind()), standsIn: (kind) => kind !== 'integration' && !integrationActive() && builtInKind() === kind })
  const carrierMoved = (kind: TunnelKind): void => { forgetAnswered(carriedBy(kind)) }
  const noteNodeRoute = nodeRouteNoter(options.note)
  /** The tunnel the person's setting alone puts a network node's host on: the default one while the whole browser is on it and the nodes were asked to follow it. */
  const nodeKindBySetting = (): TunnelKind | undefined => everywhere() && options.nodesFollow?.() === true ? present(defaultKind()) : undefined
  /** The tunnel an integration's own host leaves by (`RouteHub.hostKindOf`). */
  const hostKindOf = (principal: string): TunnelKind | undefined => {
    const integration = integrationOf(principal)
    if (integration === undefined) return undefined
    // The person's setting decides a node, as it decided the built-in nodes: the default tunnel while the whole browser is on it and the nodes were asked to follow, else direct.
    // A proxy of the system's own that applies carries what leaves (T20), so a node then follows the tunnel the whole browser is on as well, and is not left with no way out.
    if (options.nodeHost?.(principal) === true) {
      const follows = options.nodesFollow?.() === true
      const proxied = options.systemProxyApplies?.() === true
      const on = everywhere()
      const kind = on && (follows || proxied) ? present(defaultKind()) : undefined
      noteNodeRoute(principal, kind, !on ? 'the whole browser is not on a tunnel' : follows ? 'the nodes setting' : proxied ? 'a proxy of the system' : 'the nodes setting is off and no proxy of the system applies')
      return kind
    }
    return kindOf(integration.origin)
  }
  /** The tunnel an integration's own host leaves by on the person's setting alone, whatever proxy applies (`RouteHub.hostKindBySetting`): a host that is not a node leaves where its offering origin does. */
  const hostKindBySetting = (principal: string): TunnelKind | undefined => {
    const integration = integrationOf(principal)
    if (integration === undefined) return undefined
    return options.nodeHost?.(principal) === true ? nodeKindBySetting() : kindOf(integration.origin)
  }
  const integrationTable = hostTable((principal) => {
    const kind = hostKindOf(principal)
    return kind === undefined ? undefined : options.targetOf(kind)
  }, (principal) => {
    const kind = hostKindOf(principal)
    return kind === undefined ? [] : answeredBy(kind)
  })
  const hostHold = createHostHold()
  const integrationRoute = (principal: string): Route | undefined => {
    if (hostHold.held(principal)) return HELD_ROUTE
    const kind = hostKindOf(principal)
    if (kind === undefined || options.activeTunnelPrincipal?.(kind) === principal) return undefined
    return integrationTable(principal) ?? REFUSING_ROUTE
  }
  const viaTables = new Map<TunnelKind, RouteFor>()
  const routeVia = (asked: TunnelKind): RouteFor => (principal) => {
    if (integrationOf(principal) === undefined) return REFUSING_ROUTE
    // The third-party tunnel is carried by the built-in one while no integration is active: the route follows what carries it now.
    const kind = present(asked) ?? asked
    if (options.activeTunnelPrincipal?.(kind) === principal) return undefined
    let viaTable = viaTables.get(kind)
    if (viaTable === undefined) {
      viaTable = hostTable(() => options.targetOf(kind), () => answeredBy(kind))
      viaTables.set(kind, viaTable)
    }
    return viaTable(principal) ?? REFUSING_ROUTE
  }
  const routeFor: RouteFor = (key) => {
    if (integrationOf(key) !== undefined) return integrationRoute(key)
    return routed(key) ? table(identityOf(key)) ?? REFUSING_ROUTE : undefined
  }

  const stopFront = (origin: string): void => {
    const running = fronts.get(origin)
    if (running === undefined) return
    fronts.delete(origin)
    started.delete(origin)
    const stopped = running.then(async (front) => { await front.close() }, () => {}).finally(() => { stopping.delete(stopped) })
    stopping.add(stopped)
  }

  store.onChange((origin, entry, previous) => {
    health.delete(origin)
    const state = tunnelStateOf(entry, everywhere(), defaultKind())
    const before = tunnelStateOf(previous, everywhere(), defaultKind())
    // An entry that says what the default already says changes nothing for an app, whose session and identity are its own; a website still moves, from the shared session to its tunnel's profile or back.
    if (state === before && (isApp(origin) || profileOf(entry) === profileOf(previous))) return
    const now = state !== 'off'
    // Off, or the other tunnel: the front it had is let go, so the new one signs in afresh.
    stopFront(origin)
    emit(origin, now, 'switch')
  })

  return {
    routeFor,
    isRouted: routed,
    isApp,
    kindOf,
    hostKindOf,
    hostKindBySetting,
    holdHosts: (match) => {
      options.note?.('[route] the hosts of the integrations whose route moved are refused every connection until they have left')
      return hostHold.hold(match)
    },
    routeVia,
    askRouteOf: (origin) => askRouteOfIdentity(identityOf(origin)),
    kindsInUse: () => {
      const kinds = new Set<TunnelKind>()
      if (everywhere()) kinds.add(defaultKind())
      if (store.unreadable()) kinds.add(unreadableKind(defaultKind()))
      for (const [, entry] of store.entries()) if (entry !== 'off') kinds.add(entry)
      return [...new Set([...kinds].map((kind) => present(kind) ?? kind))]
    },
    profileFor: (origin) => isApp(origin) ? undefined : store.unreadable() ? profileOf(unreadableKind(defaultKind())) : profileOf(store.stateOf(origin)),
    unreadable: () => store.unreadable(),
    state: (origin) => {
      const kind = kindOf(origin)
      if (kind === undefined) return 'off'
      if (options.targetOf(kind) === undefined) return 'no-proxy'
      return health.get(identityOf(origin)) ?? 'idle'
    },
    front: async (named) => {
      if (!routed(named)) throw new Error('this origin is not routed')
      const origin = identityOf(named)
      let running = fronts.get(origin)
      if (running === undefined) {
        // Recorded as listening only while it is still the app's front: one that was switched off meanwhile is closing.
        const provider = (): RouteProvider | undefined => targetFor(origin) === undefined ? undefined : routeFor(origin)?.provider
        const asks = askRouteOfIdentity(origin)
        const answers = answeredRouteOf(origin)
        const starting: Promise<RouteFront> = startRouteFront({
          provider,
          ...(answers === undefined ? {} : { onAnswered: () => { noteTunnelAnswered(answers) } }),
          ...(options.integrationOpen === undefined || asks === undefined ? {} : { integration: options.integrationOpen(provider, asks.route) }),
          // Its secret answers a proxy challenge for its port alone, so it goes with the port: a program that takes the port next is never answered.
          onClosed: () => { void starting.then((front) => { if (started.get(origin) === front) { started.delete(origin); fronts.delete(origin) } }, () => {}) }
        }).then((front) => { if (fronts.get(origin) === starting) started.set(origin, front); return front })
        running = starting
        fronts.set(origin, starting)
        starting.catch(() => { if (fronts.get(origin) === starting) fronts.delete(origin) })
      }
      return await running
    },
    credentialsForPort: (port) => {
      for (const front of started.values()) if (front.port === port) return { username: front.username, password: front.secret }
      return undefined
    },
    carrierMoved,
    addressChanged: () => {
      health.clear()
      carrierMoved('socks5')
      // With the list unreadable, setting or clearing the address changes which origins are routed at all.
      const candidates = new Set([...(routed(SHARED_ORIGIN) || fronts.has(SHARED_ORIGIN) ? [SHARED_ORIGIN] : []), ...thirdPartyProfile(), ...store.origins(), ...fronts.keys(), ...(store.unreadable() || everywhere() ? options.installed?.() ?? [] : [])])
      for (const origin of candidates) {
        // An unreadable list sends every origin by the default tunnel while it has an address and by Nym while it has none, so the address appearing or going changes the tunnel they go through.
        const bound = kindOf(origin) === 'socks5' || (store.unreadable() && origin !== SHARED_ORIGIN && defaultKind() === 'socks5') || (!integrationActive() && defaultKind() === 'socks5' && chosenKind(origin, defaultKind(), everywhere()) === 'integration')
        if (!bound) continue
        void fronts.get(origin)?.then((front) => { front.closeTunnels() }, () => {})
        const now = routed(origin)
        if (!now) stopFront(origin)
        emit(origin, now, 'proxy')
      }
    },
    defaultKindChanged: (previous) => {
      health.clear()
      // The whole browser's tunnel is another one, and the third-party tunnel is carried by the default while no integration is active.
      forgetAnswered(['browser', ...(integrationActive() ? [] : ['integration' as const])])
      // The shared identity and every installed app that follows the default; an origin with an entry of its own, a website or an app, is where it was.
      const candidates = new Set([SHARED_ORIGIN, ...thirdPartyProfile(), ...fronts.keys(), ...(options.installed?.() ?? []), ...store.entries().filter(([, entry]) => entry === 'integration').map(([origin]) => origin)])
      for (const origin of candidates) {
        const was = kindWith(origin, previous, everywhere())
        const now = kindOf(origin)
        if (was === now) continue
        void fronts.get(origin)?.then((front) => { front.closeTunnels() }, () => {})
        if (now === undefined) stopFront(origin)
        emit(origin, now !== undefined, 'proxy')
      }
    },
    isEverywhere: everywhere,
    everywhereChanged: (previous) => {
      health.clear()
      const now = everywhere()
      if (now === previous) return
      forgetAnswered(['browser'])
      // The shared identity, and every installed app that follows the default (whether or not it has been used since the start). An origin with an entry of its own, a website or an app, is where it was.
      const affected = new Set([SHARED_ORIGIN, ...(options.installed?.() ?? [])])
      for (const origin of affected) {
        if (origin !== SHARED_ORIGIN && store.stateOf(origin) !== undefined) continue
        // Read the way `routed` reads it: the shared identity follows the setting alone, an app also the unreadable list.
        const was = kindWith(origin, defaultKind(), previous) !== undefined
        const is = routed(origin)
        if (!is) stopFront(origin)
        if (is !== was) emit(origin, is, 'switch')
      }
    },
    integrationChanged: (previousDefault = defaultKind()) => {
      health.clear()
      forgetAnswered(['integration', ...(everywhere() && (defaultKind() === 'integration' || previousDefault === 'integration') ? ['browser' as const] : [])])
      // Every origin that chose the third-party tunnel, by an entry or by the default as it was or is now. An origin that chose another tunnel is where it was.
      const candidates = new Set([SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN, ...fronts.keys(), ...store.origins(), ...(options.installed?.() ?? [])])
      for (const origin of candidates) {
        if (chosenKind(origin, defaultKind(), everywhere()) !== 'integration' && chosenKind(origin, previousDefault, everywhere()) !== 'integration') continue
        void fronts.get(origin)?.then((front) => { front.closeTunnels() }, () => {})
        emit(origin, true, 'proxy')
      }
    },
    closeTunnels: (origin) => { void fronts.get(origin)?.then((front) => { front.closeTunnels() }, () => {}) },
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    settled: async () => { await Promise.all([...stopping]) },
    dispose: async () => {
      for (const origin of [...fronts.keys()]) stopFront(origin)
      await Promise.all([...stopping])
    }
  }
}
