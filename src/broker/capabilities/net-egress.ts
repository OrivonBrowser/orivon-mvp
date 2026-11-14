// `orivon.net` for an integration that reaches the network (a Network node, Data gathering, a Tunnel or a Protocol): the same sockets as a site's,
// but reach is the address class and not a pattern list (policy/egress-reach.ts), or for a caller held to named servers only those. Sibling of
// ./net.ts, which hands a caller here once ./egress-callers.ts named it.

import type { ConnectOptions, LookupAddress } from '../../contracts/index.js'
import type { CreateBrokerOptions, DialedSocket } from '../broker-contracts.js'
import type { FailableTcpSocket, HandleEntry } from '../handles/handle-contracts.js'
import type { HandleTable } from '../handles/handles.js'
import { fail } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { isLoopbackTarget } from '../policy/connect-routed.js'
import { directEgress, egressReaches, egressTarget } from '../policy/egress-reach.js'
import type { EgressNotReached, EgressReachOptions, EgressTarget } from '../policy/egress-reach.js'
import { reachesOwnLoopbackPort } from '../policy/own-loopback.js'
import { proxyProbeUrl } from '../policy/proxy-guard.js'
import { dialThroughRoute } from '../route/routed-socket.js'
import { mapRouteError } from '../route/provider.js'
import type { Route } from '../route/provider.js'
import type { EgressCaller } from './egress-callers.js'
import { assertSocketRoom } from './socket-room.js'

/** How one egress call leaves: the name checked, and the route in force for the caller, read once. */
export interface EgressPlan {
  readonly target: EgressTarget
  /** Set only when the caller is routed and the target is not this machine: the route carries it, and nothing is resolved here. */
  readonly route: Route | undefined
  /** The route in force at all, which is why a loopback target skips the system-proxy probe. */
  readonly routed: boolean
}

/**
 * The error a name that does not exist raises. A name whose answers cannot be used is refused with it (the caller maps it, so the code, the words
 * and the platform code are those of an unresolved name), so an integration is told nothing of which names the person's own network answers.
 */
const unresolvedName = (): Error => Object.assign(new Error('the name did not resolve'), { code: 'ENOTFOUND' })

/**
 * The resolvers an integration's names go through: a name that fails to resolve, whatever the resolver's own error says, is the unresolved name's
 * error, the one a refused name raises, so the two cannot be told apart by the words or the platform code.
 */
export function maskedResolvers (deps: Pick<CreateBrokerOptions, 'resolve' | 'resolveLookup'>): Pick<CreateBrokerOptions, 'resolve' | 'resolveLookup'> {
  return {
    resolve: async (host) => { try { return await deps.resolve(host) } catch { throw unresolvedName() } },
    resolveLookup: async (host) => { try { return await deps.resolveLookup(host) } catch { throw unresolvedName() } }
  }
}

/** What a connect throws when a direct dial's name was refused: the unresolved name's error for a refusal that came of the name's answers, `denied` for any other. */
export function egressRefusal (refused: EgressNotReached, words: string): Error {
  return refused.code === 'unreachable' ? unresolvedName() : fail(refused.code, words)
}

/**
 * Checks the request and reads the route. Throws `denied` for a request no integration may make. A caller held to named servers
 * (`EgressCaller.servers`) may make only a secure connection to one of them, as `secureOnly` says the call is.
 */
export function planEgress (deps: Pick<CreateBrokerOptions, 'routeFor'>, caller: EgressCaller, hostArg: string, port: number | undefined, reach: EgressReachOptions, secureOnly = false): EgressPlan {
  const target = egressTarget(hostArg, port, reach)
  if (!target.ok) throw fail('denied', 'the connection was not authorised')
  if (caller.servers !== undefined && !(secureOnly && port !== undefined && !target.isLiteral && caller.servers.includes(`${target.host}:${String(port)}`))) {
    throw fail('denied', 'the connection was not authorised')
  }
  const live = deps.routeFor?.(caller.key)
  return { target, route: live !== undefined && !isLoopbackTarget(target.host) ? live : undefined, routed: live !== undefined }
}

/**
 * Whether a socket already open is still somewhere an integration may reach: its connected address, or for a name the
 * route carries (which this machine did not resolve) the name's own check.
 */
export function stillReaches (plan: EgressPlan, remoteAddress: string, reach: EgressReachOptions): boolean {
  return plan.route !== undefined && !plan.target.isLiteral ? true : egressReaches(plan.route === undefined ? remoteAddress : plan.target.host, reach)
}

export interface EgressNetOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly reach: EgressReachOptions
  readonly socketAllowance: (key: string) => number
  readonly toFailableSocket: (key: string, entry: HandleEntry, socketFields: Omit<DialedSocket, 'destroy'>) => FailableTcpSocket
}

export function createEgressNet ({ deps, handleTable, reach, socketAllowance, toFailableSocket }: EgressNetOptions): {
  connect: (caller: EgressCaller, opts: ConnectOptions) => Promise<FailableTcpSocket>
  lookup: (caller: EgressCaller, opts: { hostname: string }) => Promise<readonly LookupAddress[]>
} {
  const resolvers = maskedResolvers(deps)

  async function connect (caller: EgressCaller, opts: ConnectOptions): Promise<FailableTcpSocket> {
    const { key, grantId } = caller
    const plan = planEgress(deps, caller, opts.host, opts.port, reach)
    const { target, route } = plan

    return await handleTable.run(key, { on: 'grant', grantId }, async (signal) => {
      let dialed: DialedSocket
      try {
        if (route !== undefined) {
          // The route is the proxy: the name goes to it unresolved and no T20 is asked (a literal was classified above).
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSocketRoom(handleTable, key, socketAllowance(key))
          dialed = await dialThroughRoute(route, target.host, opts.port, signal)
        } else {
          const reached = await directEgress(target, opts.port, { resolve: resolvers.resolve, proxyConfigured: plan.routed ? null : deps.proxyConfigured }, reach)
          if (!reached.allowed) throw egressRefusal(reached, 'the connection was not authorised')
          if (reachesOwnLoopbackPort(reached.addresses, opts.port, deps.ownLoopbackPort)) throw fail('denied', 'the connection was not authorised')
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSocketRoom(handleTable, key, socketAllowance(key))
          dialed = await deps.dial(reached.addresses, opts.port, signal)
        }
      } catch (error) {
        throw mapIoError(error, 'net')
      }

      if (signal.aborted) {
        await dialed.destroy('revoked')
        throw fail('revoked', 'the grant authorising this connection was withdrawn')
      }
      // The dial was handed the checked list only, so this is the second look at connect: whatever the adapter ended up connected to must be reachable too.
      if (!stillReaches(plan, dialed.remoteAddress, reach)) {
        await dialed.destroy('failed')
        throw fail('denied', 'the connection was not authorised')
      }

      const { destroy, ...socketFields } = dialed
      const entry = handleTable.acquire({
        origin: key,
        kind: 'tcpSocket',
        authorisedBy: { by: 'grant', grantId },
        destroy,
        socketLimit: socketAllowance(key),
        stillCovered: () => stillReaches(plan, dialed.remoteAddress, reach)
      })
      return toFailableSocket(key, entry, socketFields)
    }, opts.signal)
  }

  async function lookup (caller: EgressCaller, opts: { hostname: string }): Promise<readonly LookupAddress[]> {
    const { key, grantId } = caller
    const plan = planEgress(deps, caller, opts.hostname, undefined, reach)
    const { target, route } = plan
    if (target.isLiteral) return [{ address: target.host, family: target.host.includes(':') ? 'IPv6' : 'IPv4' }]

    return await handleTable.run(key, { on: 'grant', grantId }, async (signal) => {
      if (signal.aborted) throw fail('revoked', 'the grant authorising this lookup was withdrawn')
      let resolved: readonly LookupAddress[]
      if (route !== undefined) {
        if (route.provider.resolve === undefined) throw fail('denied', 'the route cannot resolve names')
        try {
          resolved = await route.provider.resolve(target.host, signal)
        } catch (error) {
          throw signal.aborted ? fail('revoked', 'the grant authorising this lookup was withdrawn') : mapRouteError(error)
        }
      } else {
        try {
          // T20 covers resolution too, unless the route is the proxy (a routed caller reaching only this machine).
          const probeUrl = proxyProbeUrl(target.host)
          if (probeUrl === null) throw fail('denied', 'the hostname was not authorised')
          if (!plan.routed && await deps.proxyConfigured(probeUrl)) throw fail('denied', 'a system proxy is configured; net.lookup refuses to bypass it')
          resolved = await resolvers.resolveLookup(target.host)
        } catch (error) {
          throw mapIoError(error, 'net')
        }
      }
      // A resolver is a network scanner if its answers are not filtered: the same class rule that decides a connect.
      const reachable = resolved.filter((entry) => egressReaches(entry.address, reach))
      if (reachable.length === 0) throw mapIoError(unresolvedName(), 'net')
      return reachable
    })
  }

  return { connect, lookup }
}
