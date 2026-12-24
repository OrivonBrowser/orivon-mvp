// `orivon.net`'s entry points -- connect, connectSecure, udpBind, listen,
// listenSecure, lookup, resolve, localAddresses; udpBind, the listeners, resolve and the
// addresses live in ./net-udp.ts, ./net-listen.ts, ./net-resolve.ts and ./net-local-addresses.ts. Split
// from ../index.ts along Rule 2's seam (README.md's Design notes). SAME
// DEPENDENCY SHAPE AS ../index.ts ITSELF: the HandleTable, GrantLedger and
// `canonical` it already built are passed in, and nothing below holds state
// of its own.

import type { HandleTable } from '../handles/handles.js'
import type { FailableTcpSocket, HandleEntry } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { closedPortRefusal, dialRefusal, dialTimedOut, mapIoError, timedOutAtClosedPort } from '../io-errors.js'
import { checkConnect, connectStillAuthorised } from '../policy/connect.js'
import { reachesOwnLoopbackPort, reachesThisComputer } from '../policy/own-loopback.js'
import { NO_RESOLVER, checkRoutedConnect, isDirectTarget, isLoopbackTarget, routedStillAuthorised } from '../policy/connect-routed.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import { dialThroughRoute } from '../route/routed-socket.js'
import { checkLookup } from '../policy/lookup.js'
import { checkBind } from '../policy/bind.js'
import { createConnectSecure } from './net-connect-secure.js'
import { createResolve } from './net-resolve.js'
import { createListen } from './net-listen.js'
import { createUdpBind } from './net-udp.js'
import { createLocalAddresses } from './net-local-addresses.js'
import type { ListenerRegistry } from './listener-registry.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import { assertSocketRoom } from './socket-room.js'
import { isPublicUnicast } from '../policy/address.js'
import { proxyProbeUrl } from '../policy/proxy-guard.js'
import type { Broker, CreateBrokerOptions, DialedSocket } from '../broker-contracts.js'
import type { CapabilityKind, ConnectOptions, LookupAddress, Pattern } from '../../contracts/index.js'
import { mapRouteError } from '../route/provider.js'
import type { CallWay } from '../route/provider.js'

/**
 * The two capabilities `orivon.net.lookup` reads a grant from (d-0030,
 * narrowed by d-0031 -- docs/open-questions.md A190/A193), checked in this
 * fixed order so that when both held grants would authorise the same
 * hostname, revocation always scopes to the same one (policy/lookup.ts's
 * own README note, A171). `tcp.listen.*`/`udp.bind.*` are excluded on purpose:
 * inbound capabilities name no destination host to match a lookup against.
 *
 * `https.connect` is NOT here, and this is the load-bearing line d-0031
 * decided: `checkConnectSecure` never resolves a hostname at all -- TLS
 * certificate verification stands in for the address check `checkConnect`
 * performs -- and connectSecure resolves only a name its own pattern
 * already matched (./net-connect-secure.ts), so holding only
 * `https.connect` never lets an app force the broker to resolve an
 * arbitrary name. Folding it into this union anyway handed an
 * `https.connect`-only app a DNS-reconnaissance oracle `https.connect`
 * itself never had (A190's own finding). `tcp.connect` and `udp.send` both
 * stay: `connect`'s own pre-resolve gate (`couldAnyPatternMatch`) lets a
 * granted pattern's host through to the real resolver before any address is
 * checked, and `authorisedSend` below reuses `checkConnect` verbatim, so
 * both already let a held pattern force that same resolution today --
 * `net.lookup` under either one hands back a mapping, never a new ability.
 */
const OUTBOUND_CAPABILITIES: readonly CapabilityKind[] = ['tcp.connect', 'udp.send']

export interface NetCapabilityOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  /** Origin normalisation plus the malformed-origin 'internal' throw -- ../index.ts's own `canonical`, shared rather than redefined here. */
  readonly canonical: (origin: string) => string
  /** The origin's socket allowance. A restored app answers from its pinned manifest until it re-registers, which the ledger alone cannot see; defaults to `ledger.socketAllowance`. */
  readonly socketAllowance?: (origin: string) => number
  /** Where each successful `listen` is recorded for `web.embed`'s local pattern (ADR-0047). */
  readonly listeners: ListenerRegistry
  /** Where each successful `udpBind` is recorded, apart from the TCP listeners: the UDP ports a principal holds. */
  readonly udpSockets: ListenerRegistry
  /** How an integration on no tunnel leaves this computer (../system-proxy/); absent, it is refused while a proxy applies, as every other caller is. */
  readonly ways?: IntegrationWays | undefined
}

/** Builds `Broker['net']` -- see this file's header for why it takes the broker's own state rather than owning any of it. */
export function createNetCapability ({ deps, handleTable, ledger, canonical, listeners, udpSockets, ways, socketAllowance = (origin) => ledger.socketAllowance(origin) }: NetCapabilityOptions): Broker['net'] {
  /**
   * Builds a `FailableTcpSocket` over an already-registered handle entry --
   * shared by `connect`'s own direct acquisition and `listen`'s
   * per-accepted-connection one (code-guidelines.md Rule 3: the wrapping is
   * the same idea in both places -- attach the handle-table escape hatches
   * to a live socket's fields -- only how the entry was acquired differs).
   */
  function toFailableSocket (
    key: string,
    entry: HandleEntry,
    socketFields: Omit<DialedSocket, 'destroy'>
  ): FailableTcpSocket {
    return {
      ...socketFields,
      id: entry.id,
      closed: entry.closed,
      close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
      fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
      abort: () => { handleTable.abort(key, entry.id) },
      onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) }
    }
  }

  /** The local ports each origin's connections are dialled from now (`ConnectOptions.localPort`), so one port is never dialled from twice. */
  const dialledFrom = new Map<string, Set<number>>()

  /**
   * The port a connection is to be dialled from, or none when the caller named none. A port is named only under a held `tcp.router` pattern that covers it
   * (the same grammar as `listen`'s ranges); without one the answer is the bare `denied` of every other refusal here. A port the origin already listens on or
   * dials from is `unavailable`, the answer of a port something else holds: it tells the caller about its own sockets alone.
   */
  function sourcePortFor (key: string, localPort: number | undefined): number | undefined {
    if (localPort === undefined) return undefined
    if (!Number.isInteger(localPort) || localPort < 1024 || localPort > 65_535) throw fail('invalid', 'localPort must be a whole number from 1024 to 65535')
    const grant = ledger.currentGrant(key, 'tcp.router')
    if (grant === undefined || !checkBind(grant.patterns, localPort).allowed) throw fail('denied', 'the connection was not authorised')
    if (dialledFrom.get(key)?.has(localPort) === true || listeners.holds(key, localPort)) throw fail('unavailable', 'that local port is in use by this holder')
    return localPort
  }

  async function connect (origin: string, opts: ConnectOptions, way?: CallWay): Promise<FailableTcpSocket> {
    const key = canonical(origin)
    // Judged before anything is resolved or dialled, and held from here: two calls that name the same port in one turn cannot both pass the check above.
    const sourcePort = sourcePortFor(key, opts.localPort)
    if (sourcePort !== undefined) {
      const held = dialledFrom.get(key) ?? new Set<number>()
      held.add(sourcePort)
      dialledFrom.set(key, held)
    }
    const letGo = (): void => {
      if (sourcePort === undefined) return
      const held = dialledFrom.get(key)
      held?.delete(sourcePort)
      if (held?.size === 0) dialledFrom.delete(key)
    }
    try {
      const socket = await dial(key, opts, sourcePort, way)
      if (sourcePort !== undefined) socket.closed.then(letGo, letGo)
      return socket
    } catch (error) {
      letGo()
      throw error
    }
  }

  async function dial (key: string, opts: ConnectOptions, sourcePort: number | undefined, way: CallWay | undefined): Promise<FailableTcpSocket> {
    // THE NARROWING. `current.patterns` is what the user granted; nothing
    // below ever reads `manifest.capabilities.net.tcp.connect`, which is what
    // the app DECLARED and may be far wider (open-questions.md A18). An empty
    // grant answers exactly like no grant at all -- checkConnect's own
    // `patterns.length === 0` case -- so there is nothing else to special-case
    // here for "never granted".
    const current = ledger.currentGrant(key, 'tcp.connect')
    if (current === undefined) throw fail('denied', 'tcp.connect is not granted to this origin')

    // Read once per call: a route that changes later applies to the next one,
    // and this one is refused (`assertSameWay` below).
    // This machine itself is never sent through a route: the proxy's loopback
    // is not the app's, and nothing leaves the computer. Nor is an integration's address of the person's own network (`isDirectTarget`).
    const route = deps.routeFor?.(key, way)
    const direct = isDirectTarget(key, opts.host)
    const viaRoute = route !== undefined && !direct
    const stillRouted = direct ? undefined : sameWay(deps.routeFor, { key, way, route })
    // An integration on no route: each connection goes the way the system sends it. This machine is reached directly, and the system is not asked about it.
    const ownWay = route === undefined && ways?.carries(key) === true
    const leg = ownWay && !isLoopbackTarget(opts.host) ? ways?.leg(key, opts.host, opts.port) : undefined
    // A connection through a route leaves from the route's own port: there is no local port of this computer to dial from.
    if (viaRoute && sourcePort !== undefined) throw fail('unavailable', 'a connection through a route has no local port to dial from')

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      // `checkConnect` calls `deps.resolve` internally and does not catch
      // its rejection (policy/connect.ts is pure, and mapping I/O errors is
      // not its job), so a raw DNS failure reaches here unmapped. `deps.dial`
      // rejects raw too. Both need mapIoError; nothing else in this
      // callback throws anything but an OrivonError already, and mapIoError
      // passes those through unchanged.
      let dialed: DialedSocket
      let stillCovered: (patterns: readonly Pattern[]) => boolean
      try {
        if (viaRoute) {
          // A routed app: the route is its proxy, so T20 is not asked, and the
          // name goes to the route unresolved (policy/connect-routed.ts).
          const decision = await checkRoutedConnect(current.patterns, opts.host, opts.port)
          if (!decision.allowed) throw fail('denied', 'the connection was not authorised')
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSameWay(stillRouted)
          assertSocketRoom(handleTable, key, socketAllowance(key))
          dialed = await dialThroughRoute(route, decision.host, opts.port, signal)
          stillCovered = (patterns) => routedStillAuthorised(patterns, decision.host, opts.port)
        } else {
          // Checked BEFORE `checkConnect`, which resolves the host through
          // real Node DNS -- a query no proxy sees. Waiting until after
          // `checkConnect` would let that lookup go around a configured
          // proxy even on the path that then denies the connect itself (T20).
          // A routed app has its route as its proxy, and reaches only this
          // machine here, which needs no resolver. An integration's leg asks
          // the system itself, once a pattern may cover the host.
          if (route === undefined && !ownWay) {
            const probeUrl = proxyProbeUrl(opts.host, opts.port)
            if (probeUrl === null) throw fail('denied', 'the connection was not authorised')
            if (await deps.proxyConfigured(probeUrl)) throw fail('denied', 'a system proxy is configured; tcp.connect refuses to bypass it')
          }
          // Before the name is looked up here, and again before the dial: this call may have waited behind others for seconds.
          assertSameWay(stillRouted)
          const decision = await checkConnect(current.patterns, opts.host, opts.port, leg?.resolve ?? (route === undefined && !ownWay ? deps.resolve : NO_RESOLVER))
          if (!decision.allowed) throw fail('denied', 'the connection was not authorised')
          // Test builds only (`CreateBrokerOptions.testServer`), and only after the pattern check above: a loopback port answers for the granted
          // server, and the grant is still judged by the address the check allowed. It never widens a pattern. A connection the system sends through a proxy has none, so a test sees what the proxy carried.
          const named = deps.testServer?.(`${opts.host}:${String(opts.port)}`)
          const standIn = named !== undefined && (leg === undefined || await leg.goesDirect()) ? named : undefined
          // A port held for another principal (the loopback listeners Orivon runs, the ports an integration's declaration holds, a port another route's host holds) is no destination of
          // a connection a loopback grant covers. It is judged only for an address the grant covers, so a caller whose grant does not reach it is told what it is told of any
          // address, and it is answered as a closed port is, by dialling a port the broker keeps closed (`CreateBrokerOptions.closedPort`) in its place, on the addresses that reach this computer by the same call, at the
          // place the dial would have happened: after the checks a dial to a closed port passes, inside the same in-flight slot, so the system gives the code, the words, the system's word and the
          // time. With no such port picked it is `closedPortRefusal` at once. The addresses are what is judged, never the name asked: a name that resolves to this computer is the same
          // destination as the address.
          const heldNow = (): boolean => (reachesThisComputer(decision.addresses) && deps.loopbackGate?.(opts.port) === false) ||
            reachesOwnLoopbackPort(decision.addresses, opts.port, deps.ownLoopbackPort, key) ||
            (standIn !== undefined && reachesOwnLoopbackPort(['127.0.0.1'], standIn, deps.ownLoopbackPort, key))
          const held = heldNow()
          // Checked here too, not only after `dial` resolves below: without
          // this, a grant revoked while resolve was still pending would still
          // reach `deps.dial`, and correctness would depend entirely on the
          // INJECTED dial implementation independently honouring an
          // already-aborted signal rather than on the broker itself.
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSameWay(stillRouted)
          assertSocketRoom(handleTable, key, socketAllowance(key))
          // A held port is dialled at the port kept closed, with only the port swapped (`decoy`), and only on the addresses that reach this computer: a name that also resolves a remote address never
          // sends anything there at that port, which would tell its owner the port and that the asked one is held. The remote addresses are not dialled at all, so a held port refuses as it did before.
          const decoy = held ? deps.closedPort?.current() : undefined
          const decoyAddresses = standIn !== undefined ? ['127.0.0.1'] : decision.addresses.filter((address) => reachesThisComputer([address]))
          if (held && (decoy === undefined || decoyAddresses.length === 0)) throw closedPortRefusal()
          const onThisComputer = reachesThisComputer(decision.addresses)
          const dialWith = deps.nodeWay?.applies(key) === true && !onThisComputer ? deps.nodeWay.dial : deps.dial
          const straight = async (port: number, addresses: readonly string[], attempt: AbortSignal): Promise<DialedSocket> => sourcePort === undefined ? await dialWith(addresses, port, attempt) : await dialWith(addresses, port, attempt, sourcePort)
          const dialAt = async (port: number, addresses: readonly string[]): Promise<DialedSocket> => {
            if (standIn !== undefined) return await deps.dial(['127.0.0.1'], port, signal)
            if (leg === undefined || onThisComputer) return await straight(port, addresses, signal)
            return await leg.dial(addresses, signal, async (some, attempt) => await straight(port, some, attempt), sourcePort !== undefined)
          }
          // A dial that fails answers in the words of every failed dial (`dialRefusal`): the address it tried is not for a page, which could not read it of a held port.
          try {
            dialed = await dialAt(decoy ?? standIn ?? opts.port, decoy === undefined ? decision.addresses : decoyAddresses)
          } catch (error) {
            // A closed loopback port never leaves a connection unanswered: a dial of the port kept closed that gave up waiting means something took it and holds the connection, and its words name that port.
            if (decoy !== undefined && dialTimedOut(error)) {
              deps.closedPort?.taken(decoy)
              throw timedOutAtClosedPort(error)
            }
            throw dialRefusal(error)
          }
          if (decoy !== undefined) {
            // The port kept closed answered. A connection whose both ends are that port is the port connected to itself (a caller that dialled from it, `localPort`, or a system that gave it as the dial's own
            // end), which nothing took, so it is not replaced: no caller can burn the port by naming it. Any other means something took it: the port is replaced.
            // Either way the connection is closed unread and the caller is told what a closed port tells.
            if (dialed.localPort !== decoy || dialed.remotePort !== decoy) deps.closedPort?.taken(decoy)
            await dialed.destroy('aborted')
            throw signal.aborted ? fail('revoked', 'the grant authorising this connection was withdrawn') : closedPortRefusal()
          }
          // A dial to a name that resolves to both `::1` and `127.0.0.1` tries the second after the first is refused, so a listener of another principal that came up on the port between the check above and the
          // connect would be the one reached. The held answer is read again now that the connection stands, only for a destination that is this computer: if the port is held for this caller after all, the
          // connection is closed before anything is written to it and answered as the held port is.
          if ((standIn !== undefined || reachesThisComputer(decision.addresses)) && heldNow()) {
            await dialed.destroy('aborted')
            throw signal.aborted ? fail('revoked', 'the grant authorising this connection was withdrawn') : closedPortRefusal()
          }
          const allowedAddress = standIn === undefined ? undefined : decision.addresses[0]
          stillCovered = (patterns) => connectStillAuthorised(patterns, opts.host, allowedAddress ?? dialed.remoteAddress, opts.port)
        }
      } catch (error) {
        throw mapIoError(error, 'net')
      }

      if (signal.aborted) {
        // The grant was withdrawn while `dial` was in flight. `acquire`
        // below would still refuse to register this socket, but its own
        // cleanup path releases it with reason 'failed' -- silent fd
        // release, the right answer for a registration that never got a
        // resource, and the WRONG one here: `dialed` is a live, connected
        // socket that needs a proper revoked-style teardown, not silence.
        // Handling it here rather than leaning on `acquire`'s refusal is
        // exactly what HandleTable.run's own note asks the connect path to
        // do (../handles/handles.ts).
        await dialed.destroy('revoked')
        throw fail('revoked', 'the grant authorising this connection was withdrawn')
      }

      // Asked again: the way may have changed while the peer was being dialled.
      if (stillRouted?.() === false) {
        await dialed.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while connecting')
      }

      const { destroy, ...socketFields } = dialed
      const entry = handleTable.acquire({
        origin: key,
        kind: 'tcpSocket',
        authorisedBy: { by: 'grant', grantId: current.id },
        destroy,
        socketLimit: socketAllowance(key),
        stillCovered,
        ...(stillRouted === undefined ? {} : { stillRouted })
      })
      leg?.keep({ closed: entry.closed, end: () => { handleTable.abort(key, entry.id) } })

      return toFailableSocket(key, entry, socketFields)
    }, opts.signal)
  }

  /** `orivon.net.connectSecure` (ADR-0017) -- ./net-connect-secure.ts, sharing this file's state and `toFailableSocket`. */
  const connectSecure = createConnectSecure({ deps, handleTable, ledger, canonical, socketAllowance, toFailableSocket, ways })

  /** `orivon.net.udpBind` -- ./net-udp.ts, sharing this file's state. */
  const udpBind = createUdpBind({ deps, handleTable, ledger, canonical, socketAllowance, sockets: udpSockets, ways })

  /** `orivon.net.listen` and `listenSecure` -- ./net-listen.ts, sharing this file's state and `toFailableSocket`. */
  const { listen, listenSecure } = createListen({ deps, handleTable, ledger, canonical, socketAllowance, listeners, toFailableSocket, ways })

  /**
   * `orivon.net.lookup` (d-0030, narrowed by d-0031). Reads across
   * OUTBOUND_CAPABILITIES above -- unlike `connect`/`connectSecure`/
   * `udpBind`, there is no single capability this rides, because holding
   * EITHER of the two already lets `hostname` be force-resolved today
   * (policy/lookup.ts's own header, and policy/README.md's design note on
   * why that makes a host-only check safe). `connectSecure`'s own
   * `https.connect` grant is deliberately absent from that list -- see
   * OUTBOUND_CAPABILITIES's own doc for why.
   *
   * THE FIRST MATCHING GRANT, not every one that would match: `checkLookup`
   * is cheap and pure, so checking each held grant in turn costs nothing,
   * and picking one fixes which grant's revocation cancels this call below --
   * see OUTBOUND_CAPABILITIES's own doc for why a fixed order matters.
   *
   * NO HANDLE IS ACQUIRED. Unlike every other method in this file, `lookup`
   * produces no live resource to revoke or close later -- it resolves once
   * and hands back plain data -- so `handleTable.run` is used only for its
   * other two jobs: the per-origin in-flight budget (T11b) and cancelling a
   * slow resolution the instant the authorising grant is revoked, the same
   * guarantee `connect`'s own mid-dial abort gives a socket that never
   * finished connecting.
   */
  async function lookup (origin: string, opts: { hostname: string }, way?: CallWay): Promise<readonly LookupAddress[]> {
    const key = canonical(origin)

    let grantId: string | undefined
    let hostname: string | undefined
    let answers: readonly LookupAddress[] | undefined
    for (const capability of OUTBOUND_CAPABILITIES) {
      const grant = ledger.currentGrant(key, capability)
      if (grant === undefined) continue
      const decision = checkLookup(grant.patterns, opts.hostname)
      if (decision.allowed) { grantId = grant.id; hostname = decision.hostname; answers = decision.answers; break }
    }
    if (grantId === undefined || hostname === undefined) {
      throw fail('denied', 'the hostname was not authorised by any held network grant')
    }
    // `localhost` under a pattern naming it: the answer is a constant, so
    // there is nothing to resolve (policy/lookup.ts).
    if (answers !== undefined) return answers
    const authorisedHostname = hostname

    return await handleTable.run(key, { on: 'grant', grantId }, async (signal) => {
      // Same reasoning as every other method's mid-check guard: without
      // this, a grant revoked in the window between the loop above and
      // `run` actually starting `deps.resolveLookup` would still let the
      // real DNS call go ahead for a capability the app no longer holds.
      if (signal.aborted) throw fail('revoked', 'the grant authorising this lookup was withdrawn')
      // Read here, once the call has its turn, never before the wait for it.
      const route = deps.routeFor?.(key, way)
      // Port 443: a lookup names none, and the system is asked about the host as the web's.
      const leg = route === undefined ? ways?.leg(key, authorisedHostname, 443) : undefined
      let resolved: readonly LookupAddress[]
      if (route !== undefined) {
        // The route's own resolver, or nothing: a name is never resolved here
        // for a routed app, and a route that cannot resolve refuses.
        if (route.provider.resolve === undefined) throw fail('denied', 'the route cannot resolve names')
        try {
          resolved = await route.provider.resolve(authorisedHostname, signal)
        } catch (error) {
          throw signal.aborted ? fail('revoked', 'the grant authorising this lookup was withdrawn') : mapRouteError(error)
        }
      } else if (leg !== undefined) {
        try {
          resolved = await leg.lookup(authorisedHostname)
        } catch (error) {
          throw mapIoError(error, 'net')
        }
      } else {
        // T20 covers resolution too ("Same for DNS resolution",
        // security-model.md): checked before the real DNS call below, which
        // no proxy sees.
        const probeUrl = proxyProbeUrl(authorisedHostname)
        if (probeUrl === null) throw fail('denied', 'the hostname was not authorised by any held network grant')
        if (await deps.proxyConfigured(probeUrl)) {
          throw fail('denied', 'a system proxy is configured; net.lookup refuses to bypass it')
        }
        assertSameWay(sameWay(deps.routeFor, { key, way, route }))
        try {
          resolved = await deps.resolveLookup(authorisedHostname)
        } catch (error) {
          throw mapIoError(error, 'net')
        }
      }

      // A RESOLVER IS A NETWORK SCANNER IF ITS ANSWERS ARE NOT FILTERED, and
      // `checkLookup` cannot catch this because it decides on the NAME, before
      // any address exists. `connect` refuses a private, loopback or
      // link-local result for both pattern kinds that authorise a lookup
      // (policy/connect-patterns.ts: `any-public-unicast` and `hostname` both
      // end in `isPublicUnicast(address)`), so returning one here would hand an
      // app the internal addresses of a network it can never reach -- the
      // user's router, NAS and intranet hosts, enumerated by name and carried
      // out over a granted host. d-0030 bounds a lookup by the network grant
      // the app already holds; an address that grant could never connect to is
      // outside that bound, so the same rule decides both.
      const reachable = resolved.filter((entry) => isPublicUnicast(entry.address))

      // 'unreachable', NOT 'denied', and not an empty array: an app must not be
      // able to tell "this internal name exists" from "this name does not
      // resolve", which a distinguishable answer here would leak one probe at a
      // time. It is also the honest code -- nothing resolvable is reachable.
      if (reachable.length === 0) throw fail('unreachable', 'the hostname resolved to no address this app can reach')

      return reachable
    })
  }

  /** `orivon.net.localAddresses` -- ./net-local-addresses.ts, sharing this file's state. */
  const localAddresses = createLocalAddresses({ deps, ledger, canonical, ways })

  const resolve = createResolve({ deps, handleTable, ledger, canonical, outbound: OUTBOUND_CAPABILITIES })

  return { connect, connectSecure, udpBind, listen, listenSecure, lookup, resolve, localAddresses }
}
