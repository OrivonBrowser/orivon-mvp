// What the rest of the browser sees of the routes: the hub (which apps are routed, their route and front), the
// controller (what that does to Chromium) and the store. Built once by `routeSubsystem`; Electron-free.

import { isolationCredentials } from '../../broker/route/socks5.js'
import type { Broker } from '../../broker/broker-contracts.js'
import type { RouteProvider } from '../../broker/route/provider.js'
import type { RouteTarget } from '../../broker/route/table.js'
import { parseProxyAddress } from '../settings/proxy-checks.js'
import { createRouteController } from './route-controller.js'
import type { RouteController, RouteControllerDeps } from './route-controller.js'
import { integrationOf } from './integration-identity.js'
import { createRouteHub, SHARED_ORIGIN, THIRD_PARTY_PROFILE_ORIGIN } from './route-hub.js'
import type { RouteHub } from './route-hub.js'
import { createIntegrationTunnelProvider, INTEGRATION_TUNNEL_TARGET, isIntegrationTunnelTarget } from './integration-tunnel-server.js'
import type { IntegrationTunnelEndpoint } from './integration-tunnel-server.js'
import { createNymProvider, isNymTarget, NYM_TARGET } from './nym-provider.js'
import type { NymEndpoint, NymSubsystem } from './nym-subsystem.js'
import type { RouteEndpoint } from '../../protocols/local-node/protocol.js'
import type { NymPrivacy } from '../../protocols/nym-tunnel/protocol.js'
import type { SecureDnsValue } from '../privacy/secure-dns.js'
import { createRouteSwitch } from './route-switch.js'
import type { RouteSwitch, RouteSwitchWorld } from './route-switch.js'
import { DEFAULT_ENDPOINTS } from '../verifier/endpoints.js'
import type { RouteStore } from './route-store.js'
import type { TunnelKind } from './route-state.js'
import type { ActiveTunnel, InstalledTunnel, ThirdPartyTunnels } from './third-party-tunnels.js'
import { SHARED_INSTALLED_KEY, principalOfKey } from './tunnel-keys.js'
import type { TunnelIntegration } from './tunnel-integration.js'

/** Which hosts a move of the route ends: those that hold a call handed for a tunnel, or every one that runs. */
export type HostsEnded = 'holding' | 'running'

/** The part of the settings store the proxy, the choice of tunnel, the browser-wide setting and the name relay's switch and provider are read from. */
export interface ProxySettings {
  get: ((key: 'network.route.proxy') => string) & ((key: 'network.route.kind') => TunnelKind) & ((key: 'network.tunnel.everywhere') => boolean) & ((key: 'network.tunnel.nodes') => boolean) & ((key: 'network.nym.privacy') => NymPrivacy) & ((key: 'network.nym.enabled') => boolean) & ((key: 'privacy.resolveBehindProxy') => boolean) & ((key: 'privacy.secureDns') => SecureDnsValue)
  onChange: (listener: (change: { readonly key: string }) => void) => () => void
}

export interface RouteService {
  readonly hub: RouteHub
  readonly controller: RouteController
  readonly store: RouteStore
  /** The one path that turns an app's or a website's tunnel on or off. */
  readonly routeSwitch: RouteSwitch
  /** Where traffic of the default tunnel leaves now: Nym's target, the SOCKS5 address, or undefined when the choice is an address and none is set or it is not one. Orivon's own requests and the local nodes leave here. */
  proxy: () => RouteTarget | undefined
  /** Where traffic of the tunnel `kind` leaves now: Nym's target, the SOCKS5 address saved (undefined when none is set or it is not one), or the active tunnel integration's server (undefined when none is active). */
  targetOf: (kind: TunnelKind) => RouteTarget | undefined
  /** Like `targetOf`, but the third-party tunnel with none active reads as the built-in tunnel that carries what chose it: for sessions that fixed their kind when they opened. */
  presentTargetOf: (kind: TunnelKind) => RouteTarget | undefined
  /** Whether the whole browser goes through the tunnel unless an origin is set to off: the setting as it stands now. */
  everywhere: () => boolean
  /** The tunnel the person chose for everything that has no choice of its own: the setting as it stands now. A choice of the third-party tunnel reads as Nym while no tunnel integration is active. */
  defaultKind: () => TunnelKind
  /** The provider for a target that is not a SOCKS5 address (Nym), or undefined for one that is. */
  providerFor: (key: string, target: RouteTarget) => RouteProvider | undefined
  /** Where the local node named `key` leaves while the whole browser is on the tunnel: the tunnel's SOCKS5 address with a sign-in of its own. Rejects, in words, when the tunnel cannot carry it. */
  nodeEndpoint: (key: string) => Promise<RouteEndpoint>
  /** Called when an address `nodeEndpoint` handed out stops being the tunnel's, Nym's or the active tunnel integration's. Returns the unsubscribe. */
  onNodeRouteMoved: (listener: () => void) => () => void
  /**
   * Called when the route some hosts leave by moves (an entry, the tunnel the whole browser is on, the nodes setting, the answer about a proxy of the system's own): `match` says which principals it moved. A socket keeps the
   * route it was opened on and a call that goes on opens its next one on the new route, so the listener ends the hosts that hold a call for a tunnel (`ends` is `holding`) and answers once they have left; until every answer
   * is in, the hub refuses everything those hosts open (`RouteHub.holdHosts`). A move of the nodes setting (on or off), the whole browser going onto the tunnel the nodes follow, or that tunnel going to another while the nodes follow it ends every running node host
   * (`running`), since a call it began on the old route carries the tunnel it was handed then, which the move made untrue: none when the node left directly, so a read inside it would follow the profile of the node's site, or the tunnel the person left. Returns the removal.
   */
  onHostsMoved: (listener: (match: (principal: string) => boolean, ends: HostsEnded) => Promise<void>) => () => void
  /** The Nym tunnel: asked for by every route that leaves through it. */
  readonly nym: NymSubsystem
  /** An app was taken away: its route is cleared, and its front and sessions are let go. A route that cannot be cleared stays. */
  forget: (origin: string) => void
  /** Reads the proxy from the settings store from now on, and tells the hub when it changes. Call once the settings are read. */
  followSettings: (settings: ProxySettings) => void
  /**
   * Takes the tunnel integrations from now on: which one is active, and where its server listens. Until it is called the third-party
   * tunnel waits on the registry, and what chose it refuses; after it, no active integration means the built-in tunnel. Call once.
   */
  followThirdPartyTunnels: (tunnels: ThirdPartyTunnels) => void
  /** The tunnel integration the routes read as active now, with the name the person reads for it; undefined while none is, and until the registry has said. */
  activeTunnel: () => ActiveTunnel | undefined
  /** Called once the routes and the fall back notice are settled after the active tunnel integration, or its name, changed. Returns the removal. */
  onActiveTunnelChange: (listener: () => void) => () => void
}

const KEY = 'network.route.proxy'
const KIND_KEY = 'network.route.kind'
const EVERYWHERE_KEY = 'network.tunnel.everywhere'
const NODES_KEY = 'network.tunnel.nodes'
const PRIVACY_KEY = 'network.nym.privacy'
const NYM_KEY = 'network.nym.enabled'

export interface RouteServiceOptions {
  readonly store: RouteStore
  /** The saved proxy setting, read before the settings store is: what applies until `followSettings`. */
  readonly savedProxy: string
  /** The saved choice of where routed traffic leaves, read the same way. */
  readonly savedKind: TunnelKind
  readonly nym: NymSubsystem
  /** The secret of the profile the SOCKS5 user names are made under, kept across runs. */
  readonly isolationSecret?: Uint8Array
  /** The apps installed here, asked only while the store cannot say what was set. */
  readonly installed?: () => readonly string[]
  /** The saved browser-wide setting, read before the settings store is: what applies until `followSettings`. */
  readonly savedEverywhere?: boolean
  /** The saved setting for the network nodes to follow the tunnel, read before the settings store is: what applies until `followSettings`, so a node host that connects first is never left outside the tunnel the person asked it to follow. */
  readonly savedNodes?: boolean
  /** Overrides the browser-wide setting; for a test. */
  readonly everywhere?: () => boolean
  /** What the switch reads about the world: the app's files held here, its origin written to disk, and a website's own storage. */
  readonly switchWorld?: RouteSwitchWorld
  /** The broker, told to end an integration's sockets when the route of the site that offers it changes (see `followIntegrations` below). */
  readonly integrationBroker?: () => Pick<Broker, 'revokeIntegrations'> | undefined
  /** Reads the name relay's switch and the Secure DNS choice from the settings store, once `followSettings` has them. */
  readonly followRelay?: (settings: ProxySettings) => void
  /** How the fronts of the shared identity and of the tunnel profiles carry a host on the integration path; none carries one when left out. */
  readonly integrationOpen?: TunnelIntegration
  /** The DNS-over-HTTPS endpoints the route of a network node with no name resolution of its own looks a name up through, over the route (`RouteHubOptions.lookupEndpoints`); the verifier's own when left out. */
  readonly lookupEndpoints?: readonly string[]
  /** Called when the proxy address or the kind of tunnel the person saved moved: whether a tunnel has an address to leave by is read once when the verifier host's config is built, so the host starts again. */
  readonly onTunnelMoved?: () => void
  /** Whether the host of an integration is a network node, which `nodesFollow` decides the route of (`RouteHubOptions.nodeHost`). */
  readonly nodeHost?: (principal: string) => boolean
  /** Whether the person asked the network nodes to follow the tunnel the whole browser is on. */
  readonly nodesFollow?: () => boolean
  /** Whether a proxy of the system's own applies now, which a network node's host follows the tunnel for (`RouteHubOptions.systemProxyApplies`). */
  readonly systemProxyApplies?: () => boolean
  /**
   * Hears of the moment the answer of `systemProxyApplies` changes, and returns the removal. A network node's host leaves by the route that answer decides, and each of its sockets
   * keeps the route it was opened on, so they end then, as they do when the nodes setting moves.
   */
  readonly onSystemProxyChange?: (listener: () => void) => () => void
  readonly electron: Omit<RouteControllerDeps, 'hub'>
}

/** The tunnel the shared key stands for: the one an earlier build kept under it while that one is known, so that no other is ever used in its place. */
function sharedOf (tunnels: ThirdPartyTunnels): InstalledTunnel | undefined {
  const on = tunnels.on()
  return on.find((tunnel) => tunnel.key === SHARED_INSTALLED_KEY) ?? (principalOfKey(SHARED_INSTALLED_KEY) === undefined ? on[0] : undefined)
}

export function createRouteService (options: RouteServiceOptions): RouteService {
  let current = options.savedProxy
  let kind = options.savedKind
  let everywhereNow = options.savedEverywhere ?? false
  /** The person's setting for nodes: the saved one until the settings are followed (the file's own, read before the store, as `everywhereNow` is), and off when none was given, so a node's host is put on a tunnel only if the person said so. */
  let nodesNow = options.savedNodes ?? false
  const everywhere = options.everywhere ?? (() => everywhereNow)
  const nodesFollow = options.nodesFollow ?? (() => nodesNow)
  /** The tunnel integrations, once the registry is up; until then it is not known whether one is active. */
  let thirdParty: ThirdPartyTunnels | undefined
  /** The active tunnel integration as the routes read it: changed only together with the hub being told, so the two always agree. */
  let active: ActiveTunnel | undefined
  const targetOf = (which: TunnelKind): RouteTarget | undefined => {
    switch (which) {
      case 'nym': return NYM_TARGET
      case 'socks5': return parseProxyAddress(current)
      // The server has no address of its own to name: each use asks for it. Until the registry says which is active it waits, so the routes refuse and nothing falls back.
      case 'integration': return thirdParty === undefined || active !== undefined ? INTEGRATION_TUNNEL_TARGET : undefined
    }
  }
  /** The third-party tunnel is Nym while no tunnel integration is active: the setting is saved as chosen, and read as the default only here. */
  const defaultKind = (): TunnelKind => kind === 'integration' && thirdParty !== undefined && active === undefined ? 'nym' : kind
  const proxy = (): RouteTarget | undefined => targetOf(defaultKind())
  const presentTargetOf = (which: TunnelKind): RouteTarget | undefined => which === 'integration' && thirdParty !== undefined && active === undefined ? targetOf(defaultKind() !== 'integration' && targetOf(defaultKind()) !== undefined ? defaultKind() : 'nym') : targetOf(which)
  // The user name is the same hash of the key the SOCKS5 provider sends, so Nym isolates by app as a SOCKS5 proxy would.
  const isolation = isolationCredentials(undefined, options.isolationSecret)
  const integrationEndpoint = async (): Promise<IntegrationTunnelEndpoint> => {
    if (thirdParty === undefined || active === undefined) throw new Error('no tunnel integration is active')
    return await thirdParty.endpoint(active.principal)
  }
  const providerFor = (key: string, target: RouteTarget): RouteProvider | undefined => {
    if (isNymTarget(target)) return createNymProvider(options.nym, isolation(key).userId)
    if (isIntegrationTunnelTarget(target)) return createIntegrationTunnelProvider({ endpoint: integrationEndpoint }, isolation(key).userId)
    return undefined
  }
  let handedOut: NymEndpoint | undefined
  let handedOutIntegration: IntegrationTunnelEndpoint | undefined
  const movedListeners = new Set<() => void>()
  const nodeEndpoint = async (key: string): Promise<RouteEndpoint> => {
    const target = proxy()
    if (target === undefined) throw new Error('the tunnel has no address set')
    const credentials = isolation(`local-node:${key}`)
    if (isIntegrationTunnelTarget(target)) {
      try {
        handedOutIntegration = await integrationEndpoint()
      } catch (error) {
        throw new Error(error instanceof Error ? error.message : 'the tunnel integration is not available')
      }
      return { host: '127.0.0.1', port: handedOutIntegration.port, userId: credentials.userId, password: handedOutIntegration.secret }
    }
    if (!isNymTarget(target)) return { host: target.host, port: target.port, userId: credentials.userId, password: credentials.password }
    try {
      handedOut = await options.nym.ensure()
    } catch (error) {
      throw new Error(error instanceof Error ? error.message : 'Nym is not available')
    }
    return { host: '127.0.0.1', port: handedOut.port, userId: credentials.userId, password: handedOut.secret }
  }
  const onNodeRouteMoved = (listener: () => void): (() => void) => {
    movedListeners.add(listener)
    return () => { movedListeners.delete(listener) }
  }
  const hub = createRouteHub({ store: options.store, targetOf, defaultKind, providerFor, everywhere, activeTunnelPrincipal: (which) => which === 'integration' ? active?.principal : undefined, thirdPartyPending: () => thirdParty === undefined, ...(options.integrationOpen === undefined ? {} : { integrationOpen: options.integrationOpen }), ...(options.isolationSecret === undefined ? {} : { isolationSecret: options.isolationSecret }), lookupEndpoints: options.lookupEndpoints ?? DEFAULT_ENDPOINTS.dnsOverHttps, ...(options.nodeHost === undefined ? {} : { nodeHost: options.nodeHost }), nodesFollow, ...(options.systemProxyApplies === undefined ? {} : { systemProxyApplies: options.systemProxyApplies }), note: (line) => { console.error(line) }, ...(options.electron.isApp === undefined ? {} : { isApp: options.electron.isApp }), ...(options.installed === undefined ? {} : { installed: options.installed }) })
  const controller = createRouteController({ ...options.electron, hub })
  // The one watch on the host that carries the tunnel, which listens at another port and secret at each start: a tunnel through it before is not the one after, so what answered through the tunnel is
  // forgotten (`RouteHub.carrierMoved`), and an address a node was handed stops being the tunnel's.
  let carrier = options.nym.endpoint()
  options.nym.onChange(() => {
    const next = options.nym.endpoint()
    if (next === carrier) return
    carrier = next
    hub.carrierMoved('nym')
    if (handedOut === undefined || next === handedOut) return
    handedOut = undefined
    for (const listener of [...movedListeners]) listener()
  })
  const hostListeners = new Set<(match: (principal: string) => boolean, ends: HostsEnded) => Promise<void>>()
  const onHostsMoved = (listener: (match: (principal: string) => boolean, ends: HostsEnded) => Promise<void>): (() => void) => {
    hostListeners.add(listener)
    return () => { hostListeners.delete(listener) }
  }
  /** Ends the hosts `match` names that hold a call for a tunnel, or every one that runs (`ends`): each keeps the route its calls were served on, so the hub refuses what they open until every listener says they have left, whatever happened to them. */
  const endHosts = (match: (principal: string) => boolean, ends: HostsEnded = 'holding'): void => {
    if (hostListeners.size === 0) return
    const release = hub.holdHosts(match)
    void Promise.all([...hostListeners].map(async (listener) => {
      try {
        await listener(match, ends)
      } catch (error) {
        console.error('[route] the hosts holding a call for a tunnel did not all leave after their route moved:', error)
      }
    })).then(release, release)
  }
  /**
   * A socket an integration holds keeps the route it was opened on, and nothing else closes it when that route moves: the
   * controller drops handles of installed apps only and reloads only apps and the shared identity's tabs, and a website
   * following the browser-wide setting hears of it through the shared identity alone. So a change of the site's own route,
   * or of the shared identity's for a site that follows the default, ends the sockets of the integrations it offers.
   */
  const isNodeHost = (principal: string): boolean => options.nodeHost?.(principal) === true
  /** Whether the nodes' hosts leave by the shared identity's route now: the nodes were asked to follow it, or a proxy of the system applies (`RouteHub.hostKindOf`). */
  const nodesLeaveBySharedRoute = (): boolean => nodesFollow() || options.systemProxyApplies?.() === true
  /** Set while the hub is told that the tunnel the whole browser is on went to another one and the nodes follow it (`tellTunnelSwitch`), so its listener ends the node hosts that run, not only those that hold a call. */
  let tunnelSwitching = false
  hub.onChange((origin, routed, cause) => {
    const follows = (offering: string): boolean => options.store.unreadable() || options.store.stateOf(offering) === undefined
    const affected = (principal: string): boolean => {
      const integration = integrationOf(principal)
      // A network node's route is the person's setting for nodes, which the shared identity's move carries with it, never its offering site's own entry.
      if (integration !== undefined && isNodeHost(principal)) return origin === SHARED_ORIGIN
      return integration !== undefined && (origin === SHARED_ORIGIN ? follows(integration.origin) : integration.origin === origin)
    }
    options.integrationBroker?.()?.revokeIntegrations(affected).catch((error: unknown) => { console.error('[route] could not end the sockets of integrations on a moved route:', error) })
    // The whole browser going onto a tunnel puts the nodes' hosts on it too, when they follow the shared identity: a call one began while it left directly carries no tunnel (`nodesSettingMoved`), so it ends with every
    // other running node host, not only if it holds a call handed for a tunnel. The same when the tunnel the nodes follow goes to another one: a call a node's host began keeps the tunnel it was handed, which the person
    // has left, and a call it makes on its own behalf holds nothing. Any other move of the shared identity (an address of the tunnel, read for each connection) leaves a node where it was.
    if (origin === SHARED_ORIGIN && ((cause === 'switch' && routed && nodesLeaveBySharedRoute()) || (cause === 'proxy' && tunnelSwitching))) {
      endHosts((principal) => affected(principal) && !isNodeHost(principal))
      endHosts((principal) => affected(principal) && isNodeHost(principal), 'running')
      return
    }
    endHosts(affected)
  })
  /**
   * Whether the answer about a proxy of the system decides the route of the nodes' hosts now (`RouteHub.hostKindOf`): the whole browser is on a tunnel and the nodes were not asked to follow it, so only a proxy puts
   * them on it. Otherwise a change of the answer moves none of them: with the setting on they stay on the tunnel it names, and with the whole browser off the tunnel they leave directly either way.
   */
  const proxyDecidesNodes = (): boolean => everywhere() && !nodesFollow()
  const endNodeSockets = (): void => {
    options.integrationBroker?.()?.revokeIntegrations(isNodeHost).catch((error: unknown) => { console.error('[route] could not end the sockets of the nodes on a moved route:', error) })
  }
  /**
   * The route of the nodes' hosts moved without the shared identity's: their sockets end, each holds the route it was opened on, and so do the hosts that hold a call for a tunnel, when the move is one of the route
   * the call was handed for (a proxy of the system that decides the nodes' route came or went).
   */
  const nodeRouteMoved = (): void => {
    if (proxyDecidesNodes()) endHosts(isNodeHost)
    endNodeSockets()
  }
  /**
   * The nodes setting moved. While the whole browser is on a tunnel the tunnel a call of a node's host is handed moved with it, and a call the host began before carries the one it had: none when the node left directly, so a
   * read of the browser's own providers inside it follows the profile of the node's site, which may be direct. Every running node host ends, as a move of a route ends the hosts it moves, and what it was answering ends
   * `unavailable` and is asked again on the tunnel. With the whole browser off the tunnel the node leaves directly either way, and nothing a call began on is untrue.
   */
  const nodesSettingMoved = (): void => {
    if (everywhere()) endHosts(isNodeHost, 'running')
    endNodeSockets()
  }
  /**
   * Tells the hub of a move that took the tunnel the whole browser is on from one to another (`previous` is the tunnel it was on). While the nodes follow that tunnel, a call a node's host began carries the one
   * it was handed then, so every running node host ends with the move, as it does when the nodes setting moves; `told` is the call to the hub, whose listener reads this.
   */
  const tellTunnelSwitch = (previous: TunnelKind, told: () => void): void => {
    tunnelSwitching = defaultKind() !== previous && everywhere() && nodesFollow()
    try {
      told()
    } finally {
      tunnelSwitching = false
    }
  }
  // A node host's route reads whether a proxy of the system applies, and nothing else tells it that moved.
  options.onSystemProxyChange?.(nodeRouteMoved)
  const routeSwitch = createRouteSwitch({ targetOf, defaultKind, store: options.store, controller, hub }, options.switchWorld ?? { isPinned: () => false, isPersistable: () => false })
  const activeListeners = new Set<() => void>()
  const announceActive = (): void => { for (const listener of [...activeListeners]) listener() }
  /** Whether anything went through the third-party tunnel: the whole browser by the setting, or an origin by its entry. */
  const chosenThirdParty = (): boolean => (kind === 'integration' && everywhere()) || options.store.entries().some(([, entry]) => entry === 'integration')
  return {
    hub,
    controller,
    store: options.store,
    routeSwitch,
    proxy,
    targetOf,
    presentTargetOf,
    everywhere,
    defaultKind,
    providerFor,
    nodeEndpoint,
    onNodeRouteMoved,
    onHostsMoved,
    nym: options.nym,
    activeTunnel: () => active,
    onActiveTunnelChange: (listener) => { activeListeners.add(listener); return () => { activeListeners.delete(listener) } },
    followThirdPartyTunnels: (tunnels) => {
      const waitingDefault = defaultKind()
      thirdParty = tunnels
      active = sharedOf(tunnels)
      const read = (): void => {
        const next = sharedOf(tunnels)
        const before = active
        if (next?.principal === before?.principal) {
          // The same integration under another name: nothing leaves another way.
          active = next
          if (next?.name !== before?.name) announceActive()
          return
        }
        const previousDefault = defaultKind()
        const used = chosenThirdParty()
        active = next
        tellTunnelSwitch(previousDefault, () => { hub.integrationChanged(previousDefault) })
        // A server a node was given belongs to the integration that was active; the node asks again.
        if (handedOutIntegration !== undefined) {
          handedOutIntegration = undefined
          for (const listener of [...movedListeners]) listener()
        }
        if (next !== undefined) routeSwitch.clearFallback()
        else if (before !== undefined && used) routeSwitch.noteFallback({ name: before.name, builtIn: hub.kindOf(THIRD_PARTY_PROFILE_ORIGIN) === 'socks5' ? 'socks5' : 'nym', ...(tunnels.installed?.(before.principal) === true ? { stillInstalled: true as const } : {}) })
        announceActive()
      }
      // What chose the third-party tunnel was waiting on the registry, and now goes where it says.
      hub.integrationChanged(waitingDefault)
      tunnels.onChange(read)
      announceActive()
    },
    forget: (origin) => {
      try {
        // An unreadable list holds no entry to clear, and cannot be written to.
        if (!options.store.unreadable()) options.store.setEntry(origin, undefined)
      } catch (error) {
        console.error('[route] could not clear the route of a forgotten app:', error)
        return
      }
      controller.forget(origin)
    },
    followSettings: (settings) => {
      const read = (): void => {
        const address = settings.get(KEY)
        const chosen = settings.get(KIND_KEY)
        if (address === current && chosen === kind) return
        const previous = defaultKind()
        const addressMoved = address !== current
        current = address
        kind = chosen
        // A choice of the third-party tunnel with none active reads as Nym, so the choice may move without the default moving.
        if (defaultKind() !== previous) tellTunnelSwitch(previous, () => { hub.defaultKindChanged(previous) })
        // Only what goes through the proxy hears of its address; an address typed while Nym is the only choice in use changes no route.
        if (addressMoved) hub.addressChanged()
        options.onTunnelMoved?.()
      }
      const readEverywhere = (): void => {
        const next = settings.get(EVERYWHERE_KEY)
        if (next === everywhereNow) return
        const previous = everywhereNow
        everywhereNow = next
        hub.everywhereChanged(previous)
      }
      const readNodes = (): void => {
        const next = settings.get(NODES_KEY)
        if (next === nodesNow) return
        nodesNow = next
        nodesSettingMoved()
      }
      const readNym = (): void => { options.nym.setEnabled(settings.get(NYM_KEY)) }
      // The level the tunnel's connections are made at is part of what carries it: a change makes the next one as slow to open as a first.
      let level = settings.get(PRIVACY_KEY)
      const readPrivacy = (): void => {
        const next = settings.get(PRIVACY_KEY)
        const moved = next !== level
        level = next
        options.nym.setPrivacy(next)
        if (moved) hub.carrierMoved('nym')
      }
      read()
      readEverywhere()
      readNodes()
      readNym()
      readPrivacy()
      options.followRelay?.(settings)
      settings.onChange((change) => {
        if (change.key === KEY || change.key === KIND_KEY) read()
        else if (change.key === EVERYWHERE_KEY) readEverywhere()
        else if (change.key === NODES_KEY) readNodes()
        else if (change.key === NYM_KEY) readNym()
        else if (change.key === PRIVACY_KEY) readPrivacy()
      })
    }
  }
}
