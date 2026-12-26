// The instances of a hosted integration that run on a tunnel's route, beside the host of its own. A tunnel's websites are served by an instance
// whose own requests leave by that tunnel, so what a tunnelled site asks never goes out by this computer's address. An instance starts at the
// first call that needs it, sleeps when it goes unused as any on-demand host does (and under memory pressure, which the pool decides), and is
// never one that runs in the background. `createLoopbackRule` is the other half: an instance on one route may not connect to a local port that
// a host on another route listens on, and an instance on a tunnel's route that the nodes do not run through may reach no local port at all and listen on none. A page that declares a port to listen on (a node) has one route and no instance: two copies cannot hold one port, and an instance would
// be started with the one-time offer of an earlier node the own host is carrying in. No Electron: the pool and the declaration's spec come in, so both run under plain vitest.
import { networkInterfaces } from 'node:os'
import type { NetworkInterfaceInfo } from 'node:os'
import type { Broker } from '../../broker/broker-contracts.js'
import type { ConnectDenialReason } from '../../broker/policy/connect.js'
import type { Principal } from '../../broker/policy/principal.js'
import type { RouteFor } from '../../broker/route/provider.js'
import { IDLE_MS } from '../../integrations/lifetime.js'
import type { TunnelKind } from '../route/route-state.js'
import { callsInFlight } from './calls-in-flight.js'
import type { CallsInFlight } from './calls-in-flight.js'
import type { HostSource } from './host-handler.js'
import type { AcquireResult, HostPool, HostSpec } from './host-pool.js'
import { ROUTE_VALUE } from '../../integrations/host-offer-wire.js'

/** The route a host is on, for the loopback rule: a tunnel's, or `own`, the route its offering site has. */
export type RouteLabel = TunnelKind | 'own'

export interface LoopbackRule {
  /** Records that a host on `label` listens on the local `port`; returns how to forget it (the listener closed). */
  readonly hold: (label: RouteLabel, port: number) => () => void
  /**
   * For `CreateBrokerOptions.loopbackGate` of a host on `label`: whether it may connect or send to the local `port`. On a tunnel's route that the nodes may not serve
   * (`nodesMayServe`) never: a program on this computer keeps the route it was started with, so it is neither reached nor, by a connection, started from that route.
   * Elsewhere so unless a host on another route holds the port.
   */
  readonly gateFor: (label: RouteLabel) => (port: number) => boolean
  /** Whether a host on `label` may open a listener of its own: not on a tunnel's route that the nodes may not serve, where nothing is a node. Read at each call. */
  readonly mayListen: (label: RouteLabel) => boolean
}

/**
 * What the hosts of each route listen on: a port may be reached by hosts on the route that holds it, and by any host while none holds it. `nodesMayServe` is the browser's one rule
 * for whether the nodes serve a website of the tunnel (`nodesMayServeTunnelSites`); the rule never reads what a host is, only the route it is on.
 */
export function createLoopbackRule (nodesMayServe: (tunnel: TunnelKind) => boolean = () => true): LoopbackRule {
  const noNodes = (label: RouteLabel): boolean => label !== 'own' && !nodesMayServe(label)
  const held = new Map<number, Map<RouteLabel, number>>()
  return {
    hold: (label, port) => {
      const byRoute = held.get(port) ?? new Map<RouteLabel, number>()
      byRoute.set(label, (byRoute.get(label) ?? 0) + 1)
      held.set(port, byRoute)
      let released = false
      return () => {
        if (released) return
        released = true
        const left = (byRoute.get(label) ?? 1) - 1
        if (left > 0) byRoute.set(label, left)
        else byRoute.delete(label)
        if (byRoute.size === 0 && held.get(port) === byRoute) held.delete(port)
      }
    },
    mayListen: (label) => !noNodes(label),
    gateFor: (label) => (port) => {
      if (noNodes(label)) return false
      const byRoute = held.get(port)
      return byRoute === undefined || [...byRoute.keys()].every((holder) => holder === label)
    }
  }
}

/**
 * Whether one of this computer's own interfaces holds `address`, read at the call so an interface that came up since the last dial counts. A proxy in fake-IP mode usually gives its tunnel
 * interface an address of the range it answers names with, and a name that answered it would reach this computer. A computer whose interfaces cannot be read holds every address.
 */
export function holdsAddress (address: string, read: () => NodeJS.Dict<NetworkInterfaceInfo[]> = networkInterfaces): boolean {
  try {
    return Object.values(read()).some((infos) => infos?.some((info) => info.address === address) === true)
  } catch {
    return true
  }
}

/**
 * What a host's own net is made with (`Broker.netOn`): the route it is on (none for the declaration's own host), the loopback rule of that route, and the check of a name's answers
 * against the grant, so a name answers public addresses for every integration, and a pattern that names an address (or `localhost`) is the way to mean a place. `ownAddress` is what keeps a
 * fake-IP answer that this computer holds from being taken for a proxy's stand-in for the name.
 */
export function hostNetOptions (route: TunnelKind | undefined, routeVia: (route: TunnelKind) => RouteFor, loopback: LoopbackRule, answerRefused?: (reason: ConnectDenialReason) => void): Parameters<Broker['netOn']>[0] {
  return { ...(route === undefined ? {} : { routeFor: routeVia(route) }), loopbackGate: loopback.gateFor(route ?? 'own'), checkResolvedAnswers: true, ownAddress: holdsAddress, ...(answerRefused === undefined ? {} : { answerRefused }) }
}

export interface RouteInstancesDeps {
  readonly pool: Pick<HostPool, 'acquire' | 'sleep' | 'sleepRoutes' | 'touch'>
  /** What starts the host of the installed integration `principal` on its own route; null when it has none. An instance is made from it. */
  readonly specOf: (principal: Principal) => HostSpec | null
  /** Whether the page of `principal` declares a port to listen on (`declaresListener`): it has one route, and no instance is made for it. */
  readonly oneRoute?: (principal: Principal) => boolean
  /** Whether the instance carries work that sleeping it would cut off: it counts as used. */
  readonly busy?: (principal: Principal, route: TunnelKind) => boolean
  /** Hears that whether the nodes serve a tunnel's websites may have changed; returns how to stop hearing. Every instance is put to sleep then, since what it opened under the old answer may not stay open. */
  readonly onNodeServing?: (listener: () => void) => () => void
  /** How long every instance may go unused; left out, each one's own (`HostSpec.idleMs`). */
  readonly idleMs?: number
  /** Which hosts are answering a call; the channels' own when left out. */
  readonly calls?: CallsInFlight
  readonly now?: () => number
  /** Runs `run` once after `ms`; returns how to cancel it. */
  readonly setTimer?: (run: () => void, ms: number) => () => void
  readonly log?: (message: string) => void
}

export interface RouteInstances {
  /** Starts the instance of `principal` on `route`, or finds it live, and counts the call as use. Refused as `unknown` for an integration that is not installed, a tunnel, a node (a page that declares a port to listen on) or a host with no route to take. */
  readonly start: (principal: Principal, route: TunnelKind) => Promise<AcquireResult>
  /** Puts every instance on a route to sleep, with what each stored kept: the tunnels moved, so each starts again at its next call on the route as it now is. */
  readonly sleepAll: () => Promise<void>
  /** Stops the idle timers. The pool stops the hosts. */
  readonly shutdown: () => void
}

const realTimer = (run: () => void, ms: number): (() => void) => {
  const timer = setTimeout(run, ms)
  timer.unref()
  return () => { clearTimeout(timer) }
}

/** The spec of an integration's own host, told the tunnel it leaves by (`routeOf`, read at each ask: the nodes setting moves it) beside the values its package lends; one lent none is told nothing. */
export function toldItsRoute (spec: HostSpec | null, routeOf: () => TunnelKind | undefined): HostSpec | null {
  const lent = spec?.source.values
  if (spec === null || lent === undefined) return spec
  const values = (): Readonly<Record<string, string>> => {
    const route = routeOf()
    return route === undefined ? lent() : { ...lent(), [ROUTE_VALUE]: route }
  }
  return { ...spec, source: { ...spec.source, values } }
}

export function createRouteInstances (deps: RouteInstancesDeps): RouteInstances {
  const now = deps.now ?? Date.now
  const calls = deps.calls ?? callsInFlight
  const setTimer = deps.setTimer ?? realTimer
  const log = deps.log ?? (() => {})
  const lastUsed = new Map<string, number>()
  const timers = new Map<string, () => void>()
  const idOf = (principal: Principal, route: TunnelKind): string => `${principal} on ${route}`

  /**
   * What the instance is started from: the declaration's own spec, on `route`, never in the background and never with the one-time offer the own host is lent (that offer is the
   * own host's: an instance would take it into an empty partition of its route). A tunnel's own host and a node have no instance.
   */
  const viaSpec = (principal: Principal, route: TunnelKind): HostSpec | null => {
    const own = deps.specOf(principal)
    if (own === null || own.kind !== 'installed' || own.tunnel || deps.oneRoute?.(principal) === true) return null
    const { storage, bundleHash, component } = own.source
    const source: HostSource = { storage, bundleHash, ...(component === undefined ? {} : { component }) }
    return { ...own, source: { ...source, values: () => ({ [ROUTE_VALUE]: route }) }, route, background: false }
  }

  /** Puts the instance to sleep once it has gone unused for the idle time; a call in the meantime moves the moment back. */
  const watchIdle = (principal: Principal, route: TunnelKind): void => {
    const id = idOf(principal, route)
    if (timers.has(id)) return
    const idleMs = deps.idleMs ?? deps.specOf(principal)?.idleMs ?? IDLE_MS
    const check = (): void => {
      timers.delete(id)
      if (deps.busy?.(principal, route) === true || calls.answering(principal, route)) lastUsed.set(id, now())
      const since = now() - Math.max(lastUsed.get(id) ?? 0, calls.answeredAt(principal, route) ?? 0)
      if (since < idleMs) {
        timers.set(id, setTimer(check, idleMs - since))
        return
      }
      lastUsed.delete(id)
      deps.pool.sleep(principal, route).catch((error: unknown) => { log(`[integration-host] an instance of ${principal} on ${route} did not go to sleep: ${String(error)}`) })
    }
    timers.set(id, setTimer(check, idleMs))
  }

  const sleepAll = async (): Promise<void> => {
    for (const cancel of timers.values()) cancel()
    timers.clear()
    lastUsed.clear()
    await deps.pool.sleepRoutes()
  }
  const stopHearing = deps.onNodeServing?.(() => { sleepAll().catch((error: unknown) => { log(`[integration-host] putting the instances to sleep when the nodes' route moved failed: ${String(error)}`) }) })

  return {
    start: async (principal, route) => {
      if (deps.oneRoute?.(principal) === true) return { ok: false, reason: 'unknown' }
      const id = idOf(principal, route)
      lastUsed.set(id, now())
      const result = await deps.pool.acquire(principal, () => viaSpec(principal, route), route)
      if (!result.ok) {
        lastUsed.delete(id)
        return result
      }
      deps.pool.touch(principal, route)
      lastUsed.set(id, now())
      watchIdle(principal, route)
      return result
    },
    sleepAll,
    shutdown: () => {
      stopHearing?.()
      for (const cancel of timers.values()) cancel()
      timers.clear()
    }
  }
}
