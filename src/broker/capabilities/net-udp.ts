// `orivon.net.udpBind`, split out of ./net.ts along Rule 2's seam: a UDP
// socket is one handle that reads and writes, unlike `listen`'s stream of
// further handles (./net-listen.ts), so the two share only the grant choice
// (./net-bind-grant.ts). Takes the broker's own state, like ./net.ts, and
// holds none.

import type { BindScope, Datagram, IpFamily } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { FailableUdpSocket } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { createHeldPorts } from './held-ports.js'
import { mapIoError } from '../io-errors.js'
import { checkBind } from '../policy/bind.js'
import { checkConnect } from '../policy/connect.js'
import { NO_RESOLVER, checkRoutedConnect, isLoopbackTarget } from '../policy/connect-routed.js'
import { GENERIC_PROXY_PROBE_URL, proxyProbeUrl } from '../policy/proxy-guard.js'
import { bindGrantFor, familyArgument, requestedScope } from './net-bind-grant.js'
import { allowedAddress, requestedBind } from './chosen-endpoint.js'
import { routeBoundUdp } from './net-udp-route.js'
import type { NearAddress } from '../policy/local-addresses.js'
import { NAME_NOT_FOUND, refusedForItsAddresses } from './name-not-found.js'
import { createUdpDiscovery } from './net-udp-discovery.js'
import type { SocketDiscovery } from './net-udp-discovery.js'
import type { GrantsChangeListener } from '../grants/grant-events.js'
import type { RoutedUdpBinding } from './net-udp-route.js'
import type { BoundUdpSocket, CreateBrokerOptions, SendOutcome } from '../broker-contracts.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import type { CallWay } from '../route/provider.js'

export interface UdpBindOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  readonly socketAllowance: (origin: string) => number
  /** The broker's grants-changed signal: a withdrawn `udp.discovery` closes the sockets that use it. */
  readonly onGrantsChanged: (listener: GrantsChangeListener) => () => void
  /** Which public addresses are this computer's or its network's (./net-near.ts). */
  readonly near: NearAddress
}

export function createUdpBind ({ deps, handleTable, ledger, canonical, socketAllowance, onGrantsChanged, near }: UdpBindOptions): (origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: boolean }, way?: CallWay) => Promise<FailableUdpSocket> {
  const discovery = createUdpDiscovery({ deps, handleTable, ledger, onGrantsChanged })
  const held = createHeldPorts()

  /**
   * Authorises ONE outbound datagram, then sends it.
   *
   * READ LIVE, NOT CAPTURED AT BIND. A UDP socket has no fixed peer, so unlike
   * `connect` there is no single acquisition-time destination to check once --
   * the check has to happen per datagram, and once it does, reading the grant
   * fresh each time is what makes a revoke stop the NEXT DATAGRAM rather than
   * only the next bind. That is the lesson A70 recorded for net.close, applied
   * before it could recur here.
   *
   * `ledger.parsedPatternsFor(grant)` -- not `grant.patterns` a second time --
   * is what stops checkConnect's own `patterns.map(parsePattern)` running once
   * per PACKET: ordinary DHT/tracker traffic calls this hundreds of times a
   * second, which made that parse real, avoidable work on the broker's single
   * UI thread. Safe to reuse across calls for exactly as long as `grant`
   * itself is: see GrantLedger's own doc on why a revoke or a re-grant always
   * hands back a DIFFERENT Grant object, never this same one mutated.
   *
   * NEVER REJECTS, on any path. Its caller's only way to report a rejection is
   * to error the app's WritableStream, which errors it permanently, and a
   * denied destination is ordinary traffic for a P2P app (A87). A resolver
   * failure is 'unreachable' and a denial is 'denied', both as values.
   *
   * A ROUTED APP (`routing` is set when the socket was bound with a route in
   * force): a datagram to this machine goes out of the bound socket, and any
   * other goes through the route, named and never resolved here. The route of
   * the way the socket was bound with is also read live, and when it has
   * appeared or gone since the bind, only this machine can be reached, so a
   * socket never sends where that route does not say.
   *
   * A MULTICAST GROUP OR A BROADCAST ADDRESS, from an app holding
   * `udp.discovery`, is decided by ./net-udp-discovery.ts and needs no
   * `udp.send` pattern. Without that grant it is a destination like any other,
   * which the patterns refuse.
   */
  async function authorisedSend (
    key: string,
    rawSend: BoundUdpSocket['send'],
    datagram: Datagram,
    family: IpFamily,
    routing: RoutedUdpBinding | undefined,
    way: CallWay | undefined,
    discovering: SocketDiscovery
  ): Promise<SendOutcome> {
    const discovered = await discovering.send(datagram)
    if (discovered !== undefined) return discovered

    const grant = ledger.currentGrant(key, 'udp.send')
    if (grant === undefined) return { sent: false, code: 'denied' }
    const live = deps.routeFor?.(key, way)
    const loopback = isLoopbackTarget(datagram.address)
    const direct = (routing === undefined && live === undefined) || loopback
    // Asked again right before a datagram leaves: a proxy, a name or a route may have kept it waiting, and the person
    // can take the grant away or change the way of the socket in that time.
    const stands = (): boolean => ledger.currentGrant(key, 'udp.send') === grant && (loopback || deps.routeFor?.(key, way)?.provider === live?.provider)
    if (!direct) {
      // A route carries no packet's own lifetime, so one that asks for it is refused rather than sent without.
      if (routing === undefined || live === undefined || datagram.ttl !== undefined) return { sent: false, code: 'denied' }
      const routed = await checkRoutedConnect(grant.patterns, datagram.address, datagram.port, near)
      return routed.allowed ? await routing.sendThrough(live, routed.host, datagram.port, datagram.data, stands) : { sent: false, code: 'denied' }
    }

    let decision: Awaited<ReturnType<typeof checkConnect>>
    try {
      // Same T20 ordering as `connect`'s: before `checkConnect` resolves
      // anything, not after. A routed app has its route as its proxy.
      if (live === undefined) {
        const probeUrl = proxyProbeUrl(datagram.address, datagram.port)
        if (probeUrl === null || await deps.proxyConfigured(probeUrl) || !stands()) return { sent: false, code: 'denied' }
      }
      // Only this machine is reached directly while a route is in force, and
      // that needs no resolver.
      decision = await checkConnect(grant.patterns, datagram.address, datagram.port, live === undefined ? deps.resolve : NO_RESOLVER, ledger.parsedPatternsFor(grant), near)
    } catch (error) {
      const mapped = mapIoError(error, 'net')
      // The key is omitted, not set to undefined: exactOptionalPropertyTypes
      // is on, and the two are different values across structured clone.
      return mapped.platformCode === undefined
        ? { sent: false, code: mapped.code }
        : { sent: false, code: mapped.code, platformCode: mapped.platformCode }
    }
    if (!decision.allowed) {
      return refusedForItsAddresses(datagram.address, decision.reason)
        ? { sent: false, code: 'unreachable', platformCode: NAME_NOT_FOUND }
        : { sent: false, code: 'denied' }
    }

    // The FIRST checked literal, not the address the app named. checkConnect
    // requires EVERY answer to pass, so any of them is safe to use, and
    // sending to the name a second time would be a second resolution that
    // could answer differently from the one just checked (policy/connect.ts's
    // header -- the same T12 rule dial() follows).
    // Of the checked literals, one the socket can reach: IPv6 only for an IPv6
    // socket, else IPv4 first (a `localhost` answer holds one of each).
    const address = decision.addresses.find((one) => one.includes(':') === (family === 'ipv6')) ?? decision.addresses[0]
    if (address === undefined || !stands()) return { sent: false, code: 'denied' }
    return await rawSend({ ...datagram, address })
  }

  return async function udpBind (origin, opts, way) {
    const key = canonical(origin)

    // The narrowing, exactly as `connect` does it: what the user GRANTED, never
    // what the manifest declared. `udp.bind.*` and `udp.send` are separate
    // grants, and this one authorises only the bind -- an app that binds
    // successfully still sends nothing until `udp.send` is granted too.
    //
    // The scope picks which grants may authorise the call and which interface
    // `deps.bind` opens (./net-bind-grant.ts).
    const scope = requestedScope(opts.scope, 'net.udpBind')
    const { family, literal } = requestedBind(opts, 'net.udpBind')
    // Read once per bind. A route gives no address others can reach, so a
    // routed app binds loopback only.
    const route = deps.routeFor?.(key, way)
    if (route !== undefined && scope === 'network') throw fail('denied', 'a routed app cannot bind a network-reachable socket')
    const { grant: current, ranges } = bindGrantFor(ledger, key, 'udp.bind', scope, opts.port)
    const reuse = opts.reuseAddress === true
    if (reuse) discovery.checkReuse(key, scope, opts.port)

    // A datagram socket can send anywhere, so it is closed when its route changes, whatever its scope, and a routed one also
    // when its route goes: it could send nothing more, with nothing to tell the page.
    const stillRouted = sameWay(deps.routeFor, { key, way, route, endsWithRoute: true })

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      let bound: BoundUdpSocket
      // Forgets this socket's hold on its port.
      let forget: (() => void) | undefined
      let address: string | undefined
      try {
        // A bind names no destination to probe (../policy/proxy-guard.ts's
        // own doc on GENERIC_PROXY_PROBE_URL) -- T20 still applies: a raw
        // listening socket is reachable however the person's traffic is
        // routed, proxy or not.
        if (route === undefined && await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) {
          throw fail('denied', 'a system proxy is configured; udp.bind refuses to bypass it')
        }
        if (signal.aborted) throw fail('revoked', 'the grant authorising this bind was withdrawn')
        assertSameWay(stillRouted)
        // After the proxy: behind one, no answer may say which addresses this computer has (./net-local-addresses.ts).
        address = allowedAddress(scope, literal, key, deps)
        // Another app's port answers as a taken one does, shared or not:
        // `reuseAddress` shares with programs, never between apps.
        const free = held.free(key, ranges)
        // A shared port is named outright, so it is claimed before the bind, and
        // two apps cannot take it at once. What this app held already is asked
        // first, so the claim is not read as a port it had on IPv4.
        let before: BindScope | undefined
        if (reuse) {
          before = held.ownIpv4(key, opts.port)
          forget = held.hold(key, opts.port, family, scope, address)
        }
        bound = reuse
          ? await deps.bind(free, signal, scope, family, () => before, address, true)
          : await deps.bind(free, signal, scope, ...familyArgument(family, (port) => held.ownIpv4(key, port), address))
      } catch (error) {
        forget?.()
        throw mapIoError(error, 'net')
      }

      if (signal.aborted) {
        // Same reasoning as `connect`'s: `acquire` would refuse this, but its
        // cleanup releases with 'failed' -- silent, and wrong for a socket
        // that is actually bound and holding a port.
        forget?.()
        await bound.destroy('revoked')
        throw fail('revoked', 'the grant authorising this bind was withdrawn')
      }

      if (!stillRouted()) {
        forget?.()
        await bound.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while binding')
      }

      const routing = route === undefined ? undefined : routeBoundUdp(bound)
      const socket = routing?.socket ?? bound
      const discovering = discovery.forSocket({ origin: key, way, scope, reuse, bound })
      try {
        forget ??= held.hold(key, bound.localPort, family, scope, address)
      } catch (error) {
        await socket.destroy('failed')
        throw error
      }
      const entry = handleTable.acquire({
        origin: key,
        kind: 'udpSocket',
        authorisedBy: { by: 'grant', grantId: current.id },
        destroy: async (reason) => {
          forget?.()
          discovering.dispose()
          await socket.destroy(reason)
        },
        socketLimit: socketAllowance(key),
        stillCovered: (patterns) => checkBind(patterns, bound.localPort).allowed,
        stillRouted
      })

      discovering.attach(entry.id)

      // BUILT FIELD BY FIELD, NOT SPREAD, unlike `connect`'s socketFields.
      // `droppedInbound` is a GETTER on the adapter's object, and spreading
      // copies its value at spread time -- which is zero, forever. The app
      // would read a counter that never moves and conclude it had lost
      // nothing.
      return {
        readable: socket.readable,
        localAddress: socket.localAddress,
        localPort: socket.localPort,
        get droppedInbound () { return socket.droppedInbound },
        send: async (datagram: Datagram) => await authorisedSend(key, socket.send, datagram, family, routing, way, discovering),
        ...discovering.multicast,
        id: entry.id,
        closed: entry.closed,
        close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
        fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
        abort: () => { handleTable.abort(key, entry.id) },
        onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) }
      }
    })
  }
}
