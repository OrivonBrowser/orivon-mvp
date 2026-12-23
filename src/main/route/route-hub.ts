// Which origins (installed apps and websites alike) go through the proxy, and what each needs running for it: its
// route (read by the broker and the loader), its loopback front (read by Chromium) and its health (read by the Settings
// page and the site-info popover). Electron-free. Every tunnel has a front, an identity and a route of its own, by its key. A routed origin whose tunnel has no address,
// or is gone, gets a route that refuses: it never falls back to a direct one or to another tunnel. When the store cannot say what the person set, every origin goes through the default tunnel, or through the build's tunnel when that is the person's address and none is set.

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
import { TUNNEL_GONE_TITLE, tunnelGoneSentence } from './tunnel-gone.js'
import type { TunnelKind } from './route-state.js'
import { tabChoicesShowing, tunnelAcrossTabs } from './tab-tunnel.js'
import type { OriginTunnel } from './tab-tunnel.js'
import { defaultTunnelOfBuild } from './tunnel-keys.js'
import { integrationIdentityKey, integrationOf } from './integration-identity.js'
import { answeredRoutes } from './answered-routes.js'
import { answering, nodeRouteNoter, REFUSING_PROVIDER, REFUSING_ROUTE, resolvingByRoute, tracked } from './route-providers.js'
import { noteTunnelAnswered } from './tunnel-answered.js'
import type { AnsweredRoute } from '../../protocols/verifier-host/protocol.js'
import { DIRECT_PROFILE_ORIGIN, keyOfProfileOrigin, profileOrigin, SHARED_ORIGIN } from './profile-identity.js'
import { kindOfProfile, profileOf } from './site-partition.js'
import type { Profile } from './site-partition.js'

/** `switch`: the origin's routing changed (its own entry, or the default it follows), `proxy`: the tunnel changed. */
export type RouteChangeCause = 'switch' | 'proxy'

export { DIRECT_PROFILE_ORIGIN, keyOfProfileOrigin, PROXY_PROFILE_ORIGIN, profileOrigin, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from './profile-identity.js'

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
  const key = keyOfProfileOrigin(identity)
  return key === undefined ? undefined : { route: key }
}

/**
 * The route whose latch the first byte back through the front of `identity` answers: a tunnel profile's tunnel, or the whole browser's while the shared identity's front carries
 * it. A front of an app or of an integration answers nobody's wait.
 */
export function answeredRouteOf (identity: string): AnsweredRoute | undefined {
  if (identity === SHARED_ORIGIN) return 'browser'
  return keyOfProfileOrigin(identity)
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
  /** Where traffic of the tunnel `kind` leaves now, read on every use; undefined for the proxy when no address is set and for a tunnel that is gone, off or unknown, which refuses. */
  readonly targetOf: (kind: TunnelKind) => RouteTarget | undefined
  /** The tunnel everything with no choice of its own goes through (the whole browser while it is on a tunnel, an unreadable list). The build's when left out. */
  readonly defaultKind?: () => TunnelKind
  /** Whether the whole browser goes through the tunnel unless an origin says otherwise: the default an origin with no entry follows. */
  readonly everywhere?: () => boolean
  /** Whether `origin` is an installed app, which has an identity of its own; any other origin is a website, which shares one (the tunnel profile's, or the shared one). Every origin is an app when this is left out. */
  readonly isApp?: (origin: string) => boolean
  /** The apps installed on this computer, asked when the proxy changes while the store cannot say what was set or the browser-wide setting is on, and when that setting changes, so their sessions are pointed again. */
  readonly installed?: () => readonly string[]
  /** The secret of the profile the SOCKS5 user names are made under, kept across runs. Without it the names last as long as the run. */
  readonly isolationSecret?: Uint8Array
  /** Builds the provider for one app and proxy where the proxy is not a SOCKS5 address (a tunnel integration's server); undefined falls back to SOCKS5 with a distinct username and password per app. */
  readonly providerFor?: (key: string, target: RouteTarget) => RouteProvider | undefined
  /** The DNS-over-HTTPS endpoints a route with no name resolution of its own (a SOCKS5 proxy) looks a name up through, over the route (`resolvingByRoute`), for the host of a network node (`nodeHost`) alone; left out, such a route resolves nothing. */
  readonly lookupEndpoints?: readonly string[]
  /**
   * The integration (`integration:<origin>#<declarationId>`) that supplies the tunnel `kind`, or undefined when none does (the built-in ones, the person's own address, a key
   * nobody knows). The hosts of that integration leave by the tunnel of the site that offers it, and directly when following that chain comes back to it: it is the tunnel, and a
   * route through itself would loop. Matched against the exact principal, so a sibling declaration or an integration of another site is never exempt. Left out, none is.
   */
  readonly tunnelPrincipal?: (kind: TunnelKind) => string | undefined
  /** The name of the tunnel `kind` when an integration supplies it and it cannot be used now, which a refusal of the front says. Left out, none is. */
  readonly unavailableWords?: (kind: TunnelKind) => string | undefined
  /** Whether the person switched their own SOCKS5 address off (`ThirdPartyTunnels.ownOff`). */
  readonly ownOff?: () => boolean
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
  /** The tunnel what the script of a page at `origin` opens (`orivon.net`) goes through now: the one the tabs that show it ask for (`tunnelAcrossTabs`), else `kindOf`. Undefined when it goes through none or is refused. */
  socketKindOf: (origin: string) => TunnelKind | undefined
  /** The identity whose front carries a page the website at `origin` shows inside its own (`guest-routes.ts`): the profile of the tunnel its sockets take, its entry's profile, or the shared one; undefined where they are refused. */
  guestIdentityOf: (origin: string) => string | undefined
  /**
   * The tunnel the requests of the host of the integration `principal` leave by now, or undefined when they leave directly. A network node's follow the person's
   * setting for nodes, or a proxy of the system's own that applies (the default tunnel while the whole browser is on it and the nodes follow it or a proxy applies, else
   * direct); any other integration goes where its offering origin goes (`kindOf`), and a tunnel's own host directly when that chain of tunnels comes back to it.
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
   * was the tunnel as it was, so the routes it carries (`AnsweredRoutes.answeredBy`) are forgotten and the next load through them waits for a first answer again. Drops no connection and tells no origin.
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
   * The integration that supplies the tunnel `kind` came, went or was switched: every origin that goes through it, by an entry or by the default, drops its
   * connections and is told its route moved, and what answered through that tunnel is forgotten. Nothing is rewritten.
   */
  tunnelChanged: (kind: TunnelKind) => void
  /** Resolves when the fronts of switched-off apps have stopped. */
  settled: () => Promise<void>
  dispose: () => Promise<void>
}

export function createRouteHub (options: RouteHubOptions): RouteHub {
  const { store } = options
  const everywhere = options.everywhere ?? (() => false)
  const defaultKind = options.defaultKind ?? (defaultTunnelOfBuild)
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
  /** An unreadable list does not say which tunnel an origin picked: every origin goes through the default one, or through the build's while the default is the person's own address and none is set. Never direct, and an installed tunnel that is gone stays the default, which refuses. */
  // An address the person switched off stays the default, which refuses: the build's tunnel stands in only for one that was never set.
  const unreadableKind = (fallback: TunnelKind): TunnelKind => fallback === 'socks5' && options.targetOf(fallback) === undefined && options.ownOff?.() !== true ? defaultTunnelOfBuild() : fallback
  /** The tunnel `origin` goes through when the default tunnel is `fallback` and the whole browser is `onEverywhere`, or undefined when it is not routed. */
  const kindWith = (origin: string, fallback: TunnelKind, onEverywhere: boolean): TunnelKind | undefined => {
    const own = keyOfProfileOrigin(origin)
    if (own !== undefined) return own
    if (origin === DIRECT_PROFILE_ORIGIN) return undefined
    // The shared identity follows the browser-wide setting alone: an unreadable list puts every website in a tunnel profile, but Orivon's own requests do not change with it.
    if (origin === SHARED_ORIGIN) return onEverywhere ? fallback : undefined
    // An unreadable list is not "nothing routed", and does not say which tunnel an origin picked: every origin goes through the default tunnel, which refuses when it cannot carry it.
    if (store.unreadable()) return unreadableKind(fallback)
    const state = tunnelStateOf(store.stateOf(origin), onEverywhere, fallback)
    return state === 'off' ? undefined : state
  }
  const kindOf = (origin: string): TunnelKind | undefined => kindWith(origin, defaultKind(), everywhere())
  const routed = (origin: string): boolean => kindOf(origin) !== undefined
  /** Where `origin`'s traffic leaves now, or undefined when it is not routed or its tunnel cannot be reached. */
  const targetFor = (origin: string): RouteTarget | undefined => {
    const kind = kindOf(origin)
    return kind === undefined ? undefined : options.targetOf(kind)
  }
  /** Whose front and credentials carry `origin`'s traffic: an app its own; a website whose entry is a tunnel that tunnel's profile's, which every such website shares; any other website the shared one. */
  const identityOf = (origin: string): string => {
    if (origin === SHARED_ORIGIN || origin === DIRECT_PROFILE_ORIGIN || keyOfProfileOrigin(origin) !== undefined || isApp(origin)) return origin
    if (store.unreadable()) return profileOrigin(unreadableKind(defaultKind()))
    const entry = store.stateOf(origin)
    if (entry !== undefined && entry !== 'off') return profileOrigin(entry)
    return entry === undefined && everywhere() ? SHARED_ORIGIN : origin
  }
  /**
   * The tunnel the hosts of `principal` leave by when its offering site goes through `asked`: that tunnel, unless following each tunnel's offering site from there comes back to the
   * principal, which is when the connections are the tunnel's own and a route through them would loop.
   */
  const unlooped = (principal: string, asked: TunnelKind | undefined): TunnelKind | undefined => {
    const seen = new Set<TunnelKind>()
    for (let next = asked; next !== undefined && !seen.has(next);) {
      seen.add(next)
      const supplier = options.tunnelPrincipal?.(next)
      if (supplier === principal) return undefined
      const offering = supplier === undefined ? undefined : integrationOf(supplier)?.origin
      next = offering === undefined ? undefined : kindOf(offering)
    }
    return asked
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
      return options.nodeHost?.(principal) === true ? resolvingByRoute(provider, lookupEndpoints) : provider
    }
  })
  // An integration's host dials through the route's provider with no front between, so the first byte of what it is answered is seen at the provider, for the routes `answeredBy` says.
  const { answeredBy, forget: forgetAnswered } = answeredRoutes({ everywhere, browserKind: defaultKind })
  const carrierMoved = (kind: TunnelKind): void => { forgetAnswered(answeredBy(kind)) }
  const noteNodeRoute = nodeRouteNoter(options.note)
  /** The tunnel the person's setting alone puts a network node's host on: the default one while the whole browser is on it and the nodes were asked to follow it. */
  const nodeKindBySetting = (): TunnelKind | undefined => everywhere() && options.nodesFollow?.() === true ? defaultKind() : undefined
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
      const kind = on && (follows || proxied) ? defaultKind() : undefined
      noteNodeRoute(principal, kind, !on ? 'the whole browser is not on a tunnel' : follows ? 'the nodes setting' : proxied ? 'a proxy of the system' : 'the nodes setting is off and no proxy of the system applies')
      return unlooped(principal, kind)
    }
    return unlooped(principal, kindOf(integration.origin))
  }
  /** The tunnel an integration's own host leaves by on the person's setting alone, whatever proxy applies (`RouteHub.hostKindBySetting`): a host that is not a node leaves where its offering origin does. */
  const hostKindBySetting = (principal: string): TunnelKind | undefined => {
    const integration = integrationOf(principal)
    if (integration === undefined) return undefined
    return unlooped(principal, options.nodeHost?.(principal) === true ? nodeKindBySetting() : kindOf(integration.origin))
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
    return kind === undefined ? undefined : integrationTable(principal) ?? REFUSING_ROUTE
  }
  const viaTables = new Map<TunnelKind, RouteFor>()
  const routeVia = (kind: TunnelKind): RouteFor => (principal) => {
    if (integrationOf(principal) === undefined) return REFUSING_ROUTE
    if (options.tunnelPrincipal?.(kind) === principal) return undefined
    let viaTable = viaTables.get(kind)
    if (viaTable === undefined) {
      viaTable = hostTable(() => options.targetOf(kind), () => answeredBy(kind))
      viaTables.set(kind, viaTable)
    }
    return viaTable(principal) ?? REFUSING_ROUTE
  }
  const profileFor = (origin: string): Profile | undefined => isApp(origin) ? undefined : store.unreadable() ? profileOf(unreadableKind(defaultKind())) : profileOf(store.stateOf(origin))
  /** What the tabs that show `origin` ask of its sockets (`tunnelAcrossTabs`), or undefined when none has a tunnel choice. */
  const tabTunnelOf = (origin: string): OriginTunnel | undefined => {
    const choices = tabChoicesShowing(origin)
    return choices === undefined ? undefined : tunnelAcrossTabs(choices, origin, profileFor(origin), everywhere() ? defaultKind() : undefined)
  }
  const routeFor: RouteFor = (key) => {
    if (integrationOf(key) !== undefined) return integrationRoute(key)
    const asked = tabTunnelOf(key)
    // A tunnel a tab asks for and that cannot be carried out refuses: it never yields to the website's own route or to none.
    if (asked === 'refused') return REFUSING_ROUTE
    if (asked !== undefined) return table(profileOrigin(asked)) ?? REFUSING_ROUTE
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
    socketKindOf: (origin) => {
      const asked = tabTunnelOf(origin)
      return asked === undefined ? kindOf(origin) : asked === 'refused' ? undefined : asked
    },
    guestIdentityOf: (origin) => {
      const asked = tabTunnelOf(origin)
      const profile = asked ?? profileFor(origin)
      return asked === 'refused' ? undefined : profile === undefined ? SHARED_ORIGIN : profileOrigin(profile)
    },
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
      return [...kinds]
    },
    profileFor,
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
          unavailableTitle: TUNNEL_GONE_TITLE,
          unavailable: () => { const kind = kindOf(origin); const name = kind === undefined ? undefined : options.unavailableWords?.(kind); return name === undefined ? undefined : tunnelGoneSentence(name) },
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
      const candidates = new Set([...(routed(SHARED_ORIGIN) || fronts.has(SHARED_ORIGIN) ? [SHARED_ORIGIN] : []), ...store.origins(), ...fronts.keys(), ...(store.unreadable() || everywhere() ? options.installed?.() ?? [] : [])])
      for (const origin of candidates) {
        // With the list unreadable the address appearing or going moves every origin between the build's tunnel and the proxy.
        if (kindOf(origin) !== 'socks5' && !(store.unreadable() && origin !== SHARED_ORIGIN && defaultKind() === 'socks5')) continue
        void fronts.get(origin)?.then((front) => { front.closeTunnels() }, () => {})
        emit(origin, routed(origin), 'proxy')
      }
    },
    defaultKindChanged: (previous) => {
      health.clear()
      forgetAnswered(['browser'])
      // The shared identity and every installed app that follows the default; an origin with an entry of its own, a website or an app, is where it was.
      const candidates = new Set([SHARED_ORIGIN, ...fronts.keys(), ...(options.installed?.() ?? [])])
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
    tunnelChanged: (kind) => {
      health.clear()
      forgetAnswered(answeredBy(kind))
      const candidates = new Set([SHARED_ORIGIN, profileOrigin(kind), ...fronts.keys(), ...store.origins(), ...(options.installed?.() ?? [])])
      for (const origin of candidates) {
        if (kindOf(origin) !== kind) continue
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
