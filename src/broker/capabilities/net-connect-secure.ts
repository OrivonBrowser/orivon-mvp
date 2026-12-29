// `orivon.net.connectSecure` (ADR-0017), split out of ./net.ts
// along Rule 2's seam: a SIBLING of `connect`, not a variant of it -- checked
// against `https.connect`, a SEPARATE grant from `tcp.connect`, and dialled
// through `deps.dialSecure` (../adapters/tls-adapter.ts). Takes the broker's
// own state, like ./net.ts, and holds none. README.md's Design
// notes say why an unbound handshake is address-checked.

import type { SecureConnectOptions, Pattern } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { FailableTcpSocket, HandleEntry } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import type {
  CreateBrokerOptions, DialedSecureSocket, DialedSocket, FailableSecureTcpSocket, SecureDialOptions, SecureDialTarget
} from '../broker-contracts.js'
import { fail } from '../errors.js'
import { closedPortRefusal, dialTimedOut, endedBeforePeer, mapTlsError, timedOutAtClosedPort } from '../io-errors.js'
import { assertSocketRoom } from './socket-room.js'
import { dialFromPort, noPortOfItsOwn, requestedLocalPort } from './chosen-endpoint.js'
import type { HeldTcpPorts } from './chosen-endpoint.js'
import type { PackagePorts } from './package-ports.js'
import { localAddressTold } from './net-local-addresses.js'
import { nameNotFound, refusedForItsAddresses } from './name-not-found.js'
import { checkConnect, regrantDecision } from '../policy/connect.js'
import type { Resolver } from '../policy/connect.js'
import { checkConnectSecure, namesHostItself } from '../policy/connect-secure.js'
import type { NearAddress } from '../policy/local-addresses.js'
import { normalizeHost } from '../policy/canonical-host.js'
import { proxyProbeUrl } from '../policy/proxy-guard.js'
import { classifyAddress, isPublicUnicast } from '../policy/address.js'
import { reachesOwnLoopbackPort, reachesThisComputer } from '../policy/own-loopback.js'
import { NO_RESOLVER, isDirectTarget, isLoopbackTarget } from '../policy/connect-routed.js'
import { isInternetHost } from '../../protocols/servers/server-address.js'
import { dialSecureThroughRoute } from '../route/routed-secure.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import type { CallWay } from '../route/provider.js'

export interface ConnectSecureOptions extends HeldTcpPorts {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  readonly socketAllowance: (origin: string) => number
  /** ./net.ts's own wrapper, shared so both paths attach the same handle-table escape hatches (Rule 3). */
  readonly toFailableSocket: (key: string, entry: HandleEntry, socketFields: Omit<DialedSocket, 'destroy'>) => FailableTcpSocket
  /** ./net.ts's own: how an integration on no tunnel leaves this computer. */
  readonly ways?: IntegrationWays | undefined
  /** A moved listener is held against every caller but its package here too (./package-ports.ts). */
  readonly packagePorts: PackagePorts
  /** Which public addresses are this computer's or its network's (./net-near.ts). */
  readonly near: NearAddress
}

/**
 * Whether the handshake `options` ask for, on its own, binds `host` -- the
 * checked, normalised name -- to whoever answers: default verification,
 * against the runtime's built-in roots (this computer's own too, for a peer on
 * the internet: `trustingComputer`), of a certificate for `host` itself.
 *
 * NOT when verification is off, NOT when the app supplies its own `ca` (a
 * root it chose can vouch for any name), and NOT when `servername` makes the
 * certificate answer for some other name. Each of those is honoured, but the
 * name match alone no longer says where the socket goes, so the caller adds
 * `checkConnect`'s resolve-once address check (security-model.md T12).
 *
 * A `pfx` is judged apart (`heldToRuntimeRoots`): it may carry a root too, or
 * only the app's own certificate, and which cannot be read from here.
 */
export function bindsGrantedName (host: string, options: SecureDialOptions): boolean {
  if (options.rejectUnauthorized === false || options.ca !== undefined) return false
  const { servername } = options
  return servername === undefined || servername === '' || normalizeHost(servername) === host
}

/** True when `host` is an address literal rather than a name. */
function isLiteral (host: string): boolean {
  return classifyAddress(host) !== 'unparseable'
}

export function createConnectSecure ({ deps, handleTable, ledger, canonical, socketAllowance, toFailableSocket, listeners, leaving, packagePorts, ways, near }: ConnectSecureOptions): (origin: string, opts: SecureConnectOptions, way?: CallWay) => Promise<FailableSecureTcpSocket> {
  /** Resolve once, require every answer to pass the same grant, dial only what was checked -- `connect`'s own T12 rule, on top of the name match. */
  async function addressCheckedTarget (patterns: readonly Pattern[], host: string, port: number, resolve: Resolver = deps.resolve, fakeIpAnswers = false): Promise<SecureDialTarget> {
    const decision = await checkConnect(patterns, host, port, resolve, undefined, { near, fakeIpAnswers, ...(deps.ownAddress === undefined ? {} : { ownAddress: deps.ownAddress }) })
    if (!decision.allowed) {
      deps.answerRefused?.(decision.reason)
      if (refusedForItsAddresses(host, decision.reason)) throw nameNotFound(host)
      throw fail('denied', 'the secure connection was not authorised')
    }
    return { host, port, addresses: decision.addresses }
  }

  /**
   * The handshake binds the granted name, so the answers are not address-checked: the name and the certificate are the
   * authorisation, and a public name may well resolve to a private address (split-horizon DNS). A host instance's net
   * (`CreateBrokerOptions.checkResolvedAnswers`) holds a name to its grant too, through `addressCheckedTarget`, so what a
   * wildcard pattern reaches is public whatever the name says. The answers are resolved HERE,
   * by the injected resolver, and dialled as addresses under the name (`servername` and the certificate identity stay the
   * name): handing the bare name to the TLS dial would have Node's system resolver look it up instead.
   */
  async function nameBoundTarget (host: string, port: number, resolve: Resolver = deps.resolve): Promise<SecureDialTarget> {
    if (isLiteral(host)) return { host, port }
    const addresses = await resolve(host)
    if (addresses.length === 0) throw nameNotFound(host)
    return { host, port, addresses }
  }

  /**
   * `via`'s dial of `target`. A port held for another principal (`held`) is dialled the same way with only the port swapped for the one the broker keeps closed
   * (`CreateBrokerOptions.closedPort`), on the addresses of the target that reach this computer and no other (a name that also resolves a remote address never sends anything there at that port), so
   * the system gives the code, the words and the time of any closed port, and the credentials are checked first, as they are for any dial. A rejection that ended before a peer answered is forwarded
   * as a closed port's is. Anything past the connect (a handshake or a verification failure), a dial that gave up waiting (a closed loopback port never leaves one unanswered, so something took
   * the port and holds the connection, a stalled handshake included) or a success means something answers there: the connection is closed unread, the port is replaced, and the caller is told what a closed port tells,
   * or in port-free words that it timed out (the adapter's own name the host and the port kept closed). With no such port picked, a held port is refused at once (`closedPortRefusal`).
   *
   * A dial that was not held when it began may reach a listener that came up on the port while it ran (a name that resolves to `::1` and `127.0.0.1` is dialled on the second after the first is
   * refused). `heldNow` is the held answer read again once the connection stands: if the port is held for this caller after all, the connection is closed and answered as the held port is. The
   * handshake has begun by then, so its first bytes (carrying the name asked) have gone to that listener: the dial gives no point between the connect and the handshake to read it at.
   */
  async function dialSecureOrClosed (target: SecureDialTarget, held: boolean, via: (target: SecureDialTarget) => Promise<DialedSecureSocket>, heldNow?: () => boolean): Promise<DialedSecureSocket> {
    const decoy = held ? deps.closedPort?.current() : undefined
    if (held && decoy === undefined) throw closedPortRefusal()
    if (decoy === undefined) {
      const connected = await via(target)
      if (heldNow?.() !== true) return connected
      await connected.destroy('aborted')
      throw closedPortRefusal()
    }
    const addresses = target.addresses?.filter((address) => reachesThisComputer([address]))
    if (addresses === undefined ? !reachesThisComputer([target.host]) : addresses.length === 0) throw closedPortRefusal()
    let dialed: DialedSecureSocket
    try {
      dialed = await via({ ...target, port: decoy, ...(addresses === undefined ? {} : { addresses }) })
    } catch (error) {
      if (dialTimedOut(error)) {
        deps.closedPort?.taken(decoy)
        throw timedOutAtClosedPort(error)
      }
      if (endedBeforePeer(error)) throw error
      deps.closedPort?.taken(decoy)
      throw closedPortRefusal()
    }
    deps.closedPort?.taken(decoy)
    await dialed.destroy('aborted')
    throw closedPortRefusal()
  }

  /**
   * `target` with the roots this computer's own store adds counted (`SecureDialTarget.computerRoots`) when every address it dials is one of the internet. The name alone may have let the dial
   * through, so an address of this computer or its network is held to the runtime's roots: a company's inner server, whose certificate only this computer trusts, is not reached by a wide grant.
   */
  function trustingComputer (target: SecureDialTarget): SecureDialTarget {
    const onInternet = (target.addresses ?? [target.host]).every((address) => isPublicUnicast(address) && !near(address))
    return onInternet && target.runtimeRootsOnly !== true ? { ...target, computerRoots: true } : target
  }

  /**
   * `target` for a call with a `pfx`, whose certificates the runtime adds to what it trusts: an address that passes the
   * check is dialled as with the app's own `ca`; otherwise the name binds it only under the runtime's own roots.
   */
  async function heldToRuntimeRoots (checked: () => Promise<SecureDialTarget>, unchecked: () => Promise<SecureDialTarget>): Promise<SecureDialTarget> {
    try {
      return await checked()
    } catch {
      return { ...await unchecked(), runtimeRootsOnly: true }
    }
  }

  return async function connectSecure (origin, opts, way) {
    const key = canonical(origin)
    const { host: hostArg, port, signal: abandon, localPort: askedPort, ...options } = opts
    const localPort = requestedLocalPort(askedPort, 'net.connectSecure')

    const current = ledger.currentGrant(key, 'https.connect')
    if (current === undefined) throw fail('denied', 'https.connect is not granted to this origin')

    // Read once per call: a route that changes later applies to the next one,
    // and this one is refused. Only a peer that is reached through it goes through it (`isDirectTarget`).
    const route = deps.routeFor?.(key, way)
    const direct = isDirectTarget(key, hostArg)
    const viaRoute = route !== undefined && !direct
    const stillRouted = direct ? undefined : sameWay(deps.routeFor, { key, way, route })
    // An integration on no route: the way the system sends it, as ./net.ts's connect. This machine is reached directly, and the system is not asked about it.
    const ownWay = route === undefined && ways?.carries(key) === true
    const leg = ownWay && !isLoopbackTarget(hostArg) ? ways?.leg(key, hostArg, port) : undefined

    /**
     * Whether `port` on any of `hosts` (the name asked and the addresses it resolved to, or the one a test's stand-in answers for) is held for another principal: a loopback listener Orivon runs, a port
     * an integration's declaration holds, a port another route holds. The addresses are judged as well as the name, so a name that resolves to this computer is the destination its address is.
     */
    const holds = (hosts: readonly string[], at: number): boolean =>
      (reachesThisComputer(hosts) && (deps.loopbackGate?.(at) === false || packagePorts.heldAgainst(at, key))) || reachesOwnLoopbackPort(hosts, at, deps.ownLoopbackPort, key)

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      let dialed: DialedSecureSocket
      let host: string
      let bound: boolean
      /** Whether the name and the certificate alone authorise the dial, and the answers are not checked: a name on no route, held to no more than its handshake. */
      let nameBound: boolean
      /** Whether the handshake binds the name, a host instance holds the name's answers to the grant and tells which addresses are this computer's own: the answers of a fake-IP proxy are the name's own, and the address check accepts them unless this computer holds the address (`ConnectCheckOptions`). */
      let answersChecked: boolean
      let standIn: number | undefined
      /** Whether the system's proxy was given the name and not an address: it holds only while the grant writes that name out. */
      let carriedByName = false
      /** Whether the port is held for another principal: dialled, once the checks a dial to a closed port passes have been, at the port the broker keeps closed in its place (`dialSecureOrClosed`). */
      let held = false
      try {
        // The grant is checked against the NAME the app asked for, always --
        // never `servername`. An unbound handshake adds the address check on
        // top, so an option can only ever narrow what this reaches.
        const decision = checkConnectSecure(current.patterns, hostArg, port)
        if (!decision.allowed) throw fail('denied', 'the secure connection was not authorised')
        host = decision.host
        held = holds([host], port)
        bound = bindsGrantedName(host, options)
        nameBound = bound && route === undefined && (deps.checkResolvedAnswers !== true || isLiteral(host))
        answersChecked = bound && route === undefined && deps.checkResolvedAnswers === true && deps.ownAddress !== undefined && !isLiteral(host)
        // Test builds only (`CreateBrokerOptions.testServer`), and only after the name's own pattern check above: a loopback port answers for the
        // granted name, which stays the handshake's (`servername` and the certificate identity). It never widens a pattern: a name no pattern names never gets here.
        // A caller on a route has none, nor has one whose connection the system sends through a proxy: it goes that way, as a plain connection's does, so a test sees what the route or the proxy carried.
        standIn = viaRoute ? undefined : deps.testServer?.(`${host}:${String(port)}`)
        if (standIn !== undefined && leg !== undefined && !await leg.goesDirect()) standIn = undefined
        if (standIn !== undefined) {
          const standPort = standIn
          held = held || reachesOwnLoopbackPort(['127.0.0.1'], standPort, deps.ownLoopbackPort, key)
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSocketRoom(handleTable, key, socketAllowance(key))
          dialed = await dialSecureOrClosed({ host, port: standIn, addresses: ['127.0.0.1'], ...(isInternetHost(host) ? { computerRoots: true } : {}) }, held, async (target) => await deps.dialSecure(target, options, signal), () => holds([host], port) || reachesOwnLoopbackPort(['127.0.0.1'], standPort, deps.ownLoopbackPort, key))
        } else if (viaRoute) {
          // A routed app: no T20 (the route is its proxy), and a name is never
          // resolved here. A literal the handshake does not bind to the name
          // still gets the address check, which needs no resolver for one; a
          // name that is not bound is the proxy's to resolve (policy/
          // connect-routed.ts).
          let target: SecureDialTarget = { host, port }
          if (isLiteral(host)) {
            const checked = async (): Promise<SecureDialTarget> => { await addressCheckedTarget(current.patterns, host, port); return { host, port } }
            if (!bound) await checked()
            else if (options.pfx !== undefined) target = await heldToRuntimeRoots(checked, async () => ({ host, port }))
          }
          if (localPort !== undefined) throw noPortOfItsOwn()
          if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
          assertSameWay(stillRouted)
          assertSocketRoom(handleTable, key, socketAllowance(key))
          dialed = await dialSecureOrClosed(target, held, async (at) => await dialSecureThroughRoute(route, at, options, signal))
        } else {
          // Before ANY resolution or handshake attempt: both targets below
          // resolve `host` through `deps.resolve`, a lookup no configured
          // proxy ever sees (T20). A routed app reaching this machine is
          // checked without a resolver and dialled as literals.
          if (route === undefined && !ownWay) {
            const probeUrl = proxyProbeUrl(host, port)
            if (probeUrl === null) throw fail('denied', 'the connection was not authorised')
            if (await deps.proxyConfigured(probeUrl)) throw fail('denied', 'a system proxy is configured; connectSecure refuses to bypass it')
          }
          const dialAddresses = async (): Promise<DialedSecureSocket> => {
            // Before the name is looked up here, and again before the dial, as `connect` does.
            assertSameWay(stillRouted)
            const checked = async (): Promise<SecureDialTarget> => await addressCheckedTarget(current.patterns, host, port, leg?.resolve ?? (route === undefined && !ownWay ? deps.resolve : NO_RESOLVER), answersChecked)
            const named = async (): Promise<SecureDialTarget> => await nameBoundTarget(host, port, leg?.resolve)
            const target = trustingComputer(!nameBound ? await checked() : options.pfx === undefined ? await named() : await heldToRuntimeRoots(checked, named))
            // The name alone let this be dialled. Where it leads to this computer or its network, a failure is told
            // as for a missing name: its reason would say which ports there are open, and what answers on them.
            const inward = nameBound && !isLoopbackTarget(host) && (target.addresses ?? []).some((address) => !isPublicUnicast(address) || near(address))
            // The addresses the name resolved to are judged as the name is: a name that resolves to a port held for another principal is that port.
            held = held || holds(target.addresses ?? [], port)
            // Without this, a grant revoked between the policy check and the
            // handshake completing would still let `deps.dialSecure` run to
            // completion for a capability the app no longer holds.
            if (signal.aborted) throw fail('revoked', 'the grant authorising this connection was withdrawn')
            assertSameWay(stillRouted)
            assertSocketRoom(handleTable, key, socketAllowance(key))
            const onThisComputer = reachesThisComputer([host, ...(target.addresses ?? [])])
            const secureDial = async (at: SecureDialTarget): Promise<DialedSecureSocket> => leg === undefined || onThisComputer ? await deps.dialSecure(at, options, signal) : await leg.dialSecure(at, options, signal, deps.dialSecure)
            const from = localPort === undefined ? target : { ...target, localPort }
            try {
              return await dialSecureOrClosed(from, held, async (at) => await dialFromPort({ listeners, leaving }, key, localPort, deps, async () => await secureDial(at)), () => onThisComputer && (holds([host], port) || holds(target.addresses ?? [], port)))
            } catch (error) {
              // `denied` is a chain that ends in no root of the runtime's: something answered there too.
              if (inward && ['unreachable', 'denied'].includes(mapTlsError(error).code)) throw nameNotFound(host)
              throw error
            }
          }
          // A proxy may look a name up itself where the grant writes that very name out, it is one of the internet and the handshake is checked for it: many a company's proxy opens nothing to a bare address. Under a wildcard the integration
          // would choose the name, and so what is reached on the proxy's own network: it is looked up here, and the address checked.
          // One that names a port to leave from is not: no proxy keeps it, and `leg.dialSecure` refuses it.
          const byName = leg !== undefined && localPort === undefined && bound && !held && isInternetHost(host) && !isLiteral(host) && namesHostItself(current.patterns, host, port)
          if (byName) assertSocketRoom(handleTable, key, socketAllowance(key))
          // No address is known here to check, so a `pfx` vouches for nobody: the server's chain ends in the runtime's own roots. This computer's do count: the grant writes this very name out.
          const through = byName ? await leg.dialSecureByName({ host, port, ...(options.pfx === undefined ? { computerRoots: true } : { runtimeRootsOnly: true }) }, options, signal) : undefined
          carriedByName = through !== undefined
          dialed = through ?? await dialAddresses()
        }
      } catch (error) {
        // mapTlsError, NOT mapIoError: a failed handshake or a certificate/
        // hostname mismatch is 'unreachable' with a real platformCode, and
        // Node's TLS error codes are not POSIX errnos (io-errors.ts). An
        // OrivonError thrown above passes through unchanged.
        throw mapTlsError(error)
      }

      if (signal.aborted) {
        // `acquire` would refuse this, but its cleanup releases with
        // 'failed' -- silent, and wrong for a socket that is actually
        // connected and holding a live TLS session.
        await dialed.destroy('revoked')
        throw fail('revoked', 'the grant authorising this connection was withdrawn')
      }

      if (stillRouted?.() === false) {
        await dialed.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while connecting')
      }

      // No address was checked when the name binds the peer by itself (and no
      // route is in force), or when a route carries a name the proxy resolves.
      const addressUnchecked = standIn !== undefined || nameBound || (viaRoute && (bound || !isLiteral(host)))
      const { destroy, authorized, authorizationError, alpnProtocol, peerCertificate, ...dialedFields } = dialed
      const socketFields = { ...dialedFields, localAddress: localAddressTold(ledger, deps, key, dialedFields.localAddress) }
      const entry = handleTable.acquire({
        origin: key,
        kind: 'tcpSocket',
        authorisedBy: { by: 'grant', grantId: current.id },
        destroy,
        socketLimit: socketAllowance(key),
        stillCovered: (patterns) => {
          if (!checkConnectSecure(patterns, host, port).allowed) return false
          if (carriedByName) return namesHostItself(patterns, host, port)
          if (addressUnchecked) return true
          // A connection that closes only because this computer now holds the fake-IP answer it was let through for says so in the report, as the dial's refusal does.
          const decision = regrantDecision(patterns, host, socketFields.remoteAddress, port, { near, fakeIpAnswers: answersChecked, ...(deps.ownAddress === undefined ? {} : { ownAddress: deps.ownAddress }) })
          if (decision === 'own-address') deps.answerRefused?.('own-address')
          return decision === 'covered'
        },
        ...(stillRouted === undefined ? {} : { stillRouted })
      })

      leg?.keep({ closed: entry.closed, end: () => { handleTable.abort(key, entry.id) } })

      const handshake = authorizationError === undefined
        ? { authorized, alpnProtocol, peerCertificate }
        : { authorized, authorizationError, alpnProtocol, peerCertificate }
      return { ...toFailableSocket(key, entry, socketFields), ...handshake }
    }, abandon)
  }
}
