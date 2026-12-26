// `orivon.net.udpBind`, split out of ./net.ts along Rule 2's seam: a UDP
// socket is one handle that reads and writes, unlike `listen`'s stream of
// further handles (./net-listen.ts), so the two share only the grant choice
// (./net-bind-grant.ts). Takes the broker's own state, like ./net.ts, and
// holds none.

import { LIMITS } from '../../contracts/index.js'
import type { BindScope, Datagram, Grant, IpFamily } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { FailableUdpSocket } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { checkBind } from '../policy/bind.js'
import { canonicalAddress, classifyAddress } from '../policy/address.js'
import { checkConnect } from '../policy/connect.js'
import { reachesOwnLoopbackPort, reachesThisComputer } from '../policy/own-loopback.js'
import { NO_RESOLVER, checkRoutedConnect, isLoopbackTarget } from '../policy/connect-routed.js'
import { lanAuthorises, lanLiteral } from '../policy/lan-send.js'
import { GENERIC_PROXY_PROBE_URL, proxyProbeUrl } from '../policy/proxy-guard.js'
import { bindGrantFor, familyArgument, heldPortRefusal, landedOnTaken, requestedScope, takenPorts } from './net-bind-grant.js'
import { allowedAddress, requestedBind } from './chosen-endpoint.js'
import { assertSocketRoom } from './socket-room.js'
import type { NearAddress } from '../policy/local-addresses.js'
import { NAME_NOT_FOUND, refusedForItsAddresses } from './name-not-found.js'
import { createUdpDiscovery } from './net-udp-discovery.js'
import type { SocketDiscovery } from './net-udp-discovery.js'
import { routeBoundUdp } from './net-udp-route.js'
import type { RoutedUdpBinding } from './net-udp-route.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import type { ListenerRegistry } from './listener-registry.js'
import type { GrantsChangeEmitter } from '../grants/grant-events.js'
import { createSendDecisions } from './udp-send-decisions.js'
import type { AllowedSend, SendDecisions } from './udp-send-decisions.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import type { CallWay } from '../route/provider.js'
import type { BoundUdpSocket, CreateBrokerOptions, SendOutcome } from '../broker-contracts.js'

export interface UdpBindOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  readonly socketAllowance: (origin: string) => number
  /** The broker's record of the UDP sockets each principal holds, apart from its TCP listeners: a port another principal's socket holds is taken for a bind, and held against a datagram of the integration that declared it. */
  readonly sockets: ListenerRegistry
  /** The broker's grants-changed signal: a withdrawn `udp.discovery` closes the sockets that use it. */
  readonly onGrantsChanged: GrantsChangeEmitter['onChange']
  /** ./net.ts's own: how an integration on no tunnel leaves this computer. */
  readonly ways?: IntegrationWays | undefined
  /** Which public addresses are this computer's or its network's (./net-near.ts). */
  readonly near: NearAddress
}

const DENIED: SendOutcome = { sent: false, code: 'denied' }

/** Of the checked literals, one the socket can reach: IPv6 only for an IPv6 socket, else IPv4 first (a `localhost` answer holds one of each). */
function reachable (addresses: readonly string[], family: IpFamily): string | undefined {
  return addresses.find((one) => one.includes(':') === (family === 'ipv6')) ?? addresses[0]
}

/** What one bound socket's sends go through. */
interface SendingSocket {
  readonly rawSend: BoundUdpSocket['send']
  /** What the app asked the socket to be, which picks the address of a destination that has several. */
  readonly family: IpFamily
  /** Set when the socket was bound with a route in force. */
  readonly routing: RoutedUdpBinding | undefined
  /** Set when it holds no socket of this computer (`authorisedSend`, AN INTEGRATION BEHIND THE SYSTEM'S PROXY). */
  readonly unbound: boolean
  /** The way of the page that bound it, which each datagram asks its route with. */
  readonly way: CallWay | undefined
  readonly decisions: SendDecisions
  /** The same for what `udp.send.lan` allowed, apart: either grant may be taken back alone, and takes with it what it allowed. */
  readonly lanDecisions: SendDecisions
  /** What `udp.discovery` adds to the socket. */
  readonly discovering: SocketDiscovery
}

export function createUdpBind ({ deps, handleTable, ledger, canonical, socketAllowance, sockets, onGrantsChanged, ways, near }: UdpBindOptions): (origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: boolean }, way?: CallWay) => Promise<FailableUdpSocket> {
  const discovery = createUdpDiscovery({ deps, handleTable, ledger, onGrantsChanged, ways })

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
   * AN INTEGRATION BEHIND THE SYSTEM'S PROXY (`unbound`) holds no socket of
   * this computer: what its grant covers is handed to the stand-in, which
   * answers DNS questions and refuses the rest (../system-proxy/dns-datagrams.ts).
   * The system is not asked, since nothing leaves in a datagram.
   *
   * `udp.send.lan` is the second grant, for a device on the person's own
   * network, read live like the first. It authorises nothing for a routed app
   * or behind the system's proxy: sent directly it would go round them, and
   * through a route it would reach the network at the far end, which is not
   * the person's.
   */
  async function authorisedSend (key: string, socket: SendingSocket, datagram: Datagram, turn: Promise<void> | undefined, handedOver: () => void): Promise<SendOutcome> {
    for (;;) {
      const grant = ledger.currentGrant(key, 'udp.send')
      const { routing, way } = socket
      const live = deps.routeFor?.(key, way)
      const lan = live === undefined && routing === undefined && !socket.unbound ? ledger.currentGrant(key, 'udp.send.lan') : undefined
      if (grant === undefined && lan === undefined) return DENIED
      if (socket.unbound) {
        if (grant === undefined) return DENIED
        const address = live === undefined ? canonicalAddress(datagram.address) : null
        // The proxy carries no packet's own lifetime either, so one that asks for it is refused rather than answered without.
        if (address === null || datagram.ttl !== undefined) return DENIED
        const covered = await checkConnect(grant.patterns, address, datagram.port, NO_RESOLVER, ledger.parsedPatternsFor(grant), { near })
        return covered.allowed ? await socket.rawSend({ ...datagram, address }) : DENIED
      }

      const direct = (routing === undefined && live === undefined) || isLoopbackTarget(datagram.address)
      if (!direct) {
        // A route carries no packet's own lifetime, so one that asks for it is refused rather than sent without.
        if (grant === undefined || routing === undefined || live === undefined || datagram.ttl !== undefined) return DENIED
        const routed = await checkRoutedConnect(grant.patterns, datagram.address, datagram.port, near)
        if (!routed.allowed) return DENIED
        // The route's channel may take long to open: by then the grant may be gone, or the way of the socket may lead elsewhere.
        const stands = (): boolean => ledger.currentGrant(key, 'udp.send') === grant && deps.routeFor?.(key, way)?.provider === live.provider
        return await routing.sendThrough(live, routed.host, datagram.port, datagram.data, stands)
      }

      const decided = await decideDirect(grant, lan, live !== undefined, datagram, () => deps.routeFor?.(key, way) !== undefined)
      if ('sent' in decided) return decided
      if (turn !== undefined) await turn
      const literal = classifyAddress(datagram.address) !== 'unparseable'
      // A name that was slow to resolve, its own or that of one before it, may have outlasted the answer about the proxy (T20).
      if (live === undefined && (turn !== undefined || !literal) && await proxied(decided.probeUrl)) return DENIED
      // What it was decided under may have gone meanwhile. Whether there is a route is asked, never whether it is the same
      // one: a datagram that leaves here goes through none, and `routeFor` may build the route it hands out at each read.
      if (ledger.currentGrant(key, 'udp.send') !== grant || (deps.routeFor?.(key, way) === undefined) !== (live === undefined)) continue
      if (lan !== undefined && ledger.currentGrant(key, 'udp.send.lan') !== lan) continue

      const under = decided.byLan ? lan : grant
      if (literal && under !== undefined) (decided.byLan ? socket.lanDecisions : socket.decisions).keep(under, datagram.address, datagram.port, decided)
      const sending = leave(key, socket, datagram, decided)
      handedOver()
      return await sending
    }
  }

  /**
   * Hands one datagram to the bound socket. Every one that goes through no route leaves this computer from here, remembered or decided
   * just now, so what has to be looked at as it goes is looked at in one place, with nothing awaited after it.
   *
   * It goes to a checked literal the socket can reach (`reachable`), not the address the app named. checkConnect
   * requires EVERY answer to pass, so any of them is safe to use, and
   * sending to the name a second time would be a second resolution that
   * could answer differently from the one just checked (policy/connect.ts's
   * header -- the same T12 rule dial() follows).
   */
  async function leave (key: string, { rawSend, family }: SendingSocket, datagram: Datagram, { addresses }: AllowedSend): Promise<SendOutcome> {
    // The loopback listeners Orivon runs, the ports another integration's declaration holds and a port another route's host holds are no destination of a datagram a loopback grant covers, as they are none of
    // a connection (./net.ts). Only an address the grant covers is judged, so a caller whose grant does not reach it is told what it is told of any address. The datagram is dropped, and what the sender is
    // told is what a datagram to a closed port tells it, on the address it names: an empty datagram is sent from this same socket to the port the broker keeps closed
    // (`CreateBrokerOptions.closedPort`) on the first address that reaches this computer, so the system gives its own answer for that address family (a send to `::1` from an IPv4 socket is
    // refused, one to a closed `127.0.0.1` port is `sent`, one to `0.0.0.0` follows the system) and its own time. The payload never leaves, and the held port is never sent anything. With no such
    // port picked it is reported `sent`, as a datagram to a port nothing listens on is on most addresses.
    // Judged and sent in one run with nothing awaited between them, so no socket registers between the check and the call that sends (a routed socket's loopback datagram goes straight to the bound socket's send).
    if ((reachesThisComputer(addresses) && deps.loopbackGate?.(datagram.port) === false) || reachesOwnLoopbackPort(addresses, datagram.port, deps.ownLoopbackPort?.forDatagram ?? deps.ownLoopbackPort, key)) {
      const decoy = deps.closedPort?.current()
      const local = reachable(addresses.filter((address) => reachesThisComputer([address])), family)
      if (decoy === undefined || local === undefined) return { sent: true }
      // The size the adapter refuses, refused for a held port as for a closed one.
      if (datagram.data.byteLength > LIMITS.maxDatagramBytes) return { sent: false, code: 'invalid' }
      return await rawSend({ ...datagram, data: new Uint8Array(0), address: local, port: decoy })
    }
    const address = reachable(addresses, family)
    if (address === undefined) return DENIED
    return await rawSend(address === datagram.address ? datagram : { ...datagram, address })
  }

  /** Whether the person's traffic to `probeUrl` goes through a proxy, a destination no URL names included (T20). */
  const proxied = async (probeUrl: string | null): Promise<boolean> => probeUrl === null || await deps.proxyConfigured(probeUrl)

  /** Whether `grant`, or `lan` for a device on the person's own network, lets one datagram out of the bound socket, to which addresses and by which of the two; or the outcome of a refusal. `routedNow` reads the route again: it may appear while something is awaited here. */
  async function decideDirect (grant: Grant | undefined, lan: Grant | undefined, routed: boolean, datagram: Datagram, routedNow: () => boolean): Promise<AllowedSend & { readonly byLan: boolean } | SendOutcome> {
    let byLan = false
    const lanSpeaksFor = lan === undefined
      ? undefined
      : (address: string): boolean => {
          const authorised = lanAuthorises(lan.patterns, address, datagram.port, deps.isNetworkBroadcast)
          byLan ||= authorised
          return authorised
        }
    const probeUrl = proxyProbeUrl(datagram.address, datagram.port)
    let decision: Awaited<ReturnType<typeof checkConnect>>
    try {
      // Same T20 ordering as `connect`'s: before `checkConnect` resolves
      // anything, not after. A routed app has its route as its proxy.
      // The name is not looked up here once a route has appeared; this machine itself stays reachable.
      if (!routed && (await proxied(probeUrl) || (!isLoopbackTarget(datagram.address) && routedNow()))) return DENIED
      const device = lan === undefined ? null : lanLiteral(lan.patterns, datagram.address, datagram.port, deps.isNetworkBroadcast)
      if (device !== null) return { addresses: [device], probeUrl, byLan: true }
      if (grant === undefined) return DENIED
      // Only this machine is reached directly while a route is in force, and
      // that needs no resolver.
      decision = await checkConnect(
        grant.patterns, datagram.address, datagram.port, routed ? NO_RESOLVER : deps.resolve, ledger.parsedPatternsFor(grant),
        lanSpeaksFor === undefined ? { near } : { near, alsoAuthorises: lanSpeaksFor }
      )
    } catch (error) {
      const mapped = mapIoError(error, 'net')
      // The key is omitted, not set to undefined: exactOptionalPropertyTypes
      // is on, and the two are different values across structured clone.
      return mapped.platformCode === undefined
        ? { sent: false, code: mapped.code }
        : { sent: false, code: mapped.code, platformCode: mapped.platformCode }
    }
    if (decision.allowed) return { addresses: decision.addresses, probeUrl, byLan }
    return refusedForItsAddresses(datagram.address, decision.reason) ? { sent: false, code: 'unreachable', platformCode: NAME_NOT_FOUND } : DENIED
  }

  /**
   * `authorisedSend` for a datagram whose every answer is at hand, in one step: the grant that stands now is the one its
   * destination was allowed under, no route is in force, and the proxy probe knows the destination has none. Anything
   * else is `undefined`, never an answer, and takes the whole way. Whether the port is held is never remembered: `leave` asks.
   * Nor is whether an address on the person's own network is one device: joining a network can make it that network's broadcast.
   * Nor is whether a public address is near: joining a network can make it a neighbour's.
   */
  function sendAtOnce (key: string, socket: SendingSocket, datagram: Datagram): Promise<SendOutcome> | undefined {
    if (socket.routing !== undefined || socket.unbound) return undefined
    const grant = ledger.currentGrant(key, 'udp.send')
    const lan = ledger.currentGrant(key, 'udp.send.lan')
    const onLan = lan === undefined ? undefined : socket.lanDecisions.get(lan, datagram.address, datagram.port)
    const byGrant = grant === undefined ? undefined : socket.decisions.get(grant, datagram.address, datagram.port)
    const allowed = (byGrant?.addresses.some(near) === true ? undefined : byGrant) ??
      (onLan?.addresses.every((address) => deps.isNetworkBroadcast?.(address) === false) === true ? onLan : undefined)
    if (allowed === undefined || allowed.probeUrl === null) return undefined
    if (deps.routeFor?.(key, socket.way) !== undefined || deps.proxyConfigured.known?.(allowed.probeUrl) !== false) return undefined
    return leave(key, socket, datagram, allowed)
  }

  /**
   * One socket's sends. Datagrams for one destination leave the bound socket in the order they were given: each is decided
   * at once, and handed over when the one before it for the same place was handed over or refused. One for another place
   * does not wait, or a name that is slow to resolve would hold up every peer.
   *
   * A MULTICAST GROUP OR A BROADCAST ADDRESS, from a holder of `udp.discovery`, is ./net-udp-discovery.ts's to decide and
   * needs no `udp.send` pattern. Without that grant it is a destination like any other, which the patterns refuse.
   */
  function createSender (key: string, bound: Omit<SendingSocket, 'decisions' | 'lanDecisions'>): (datagram: Datagram) => Promise<SendOutcome> {
    const socket: SendingSocket = { ...bound, decisions: createSendDecisions(), lanDecisions: createSendDecisions() }
    /** By place, the turn of the last datagram that is not handed over yet. */
    const turns = new Map<string, Promise<void>>()

    async function inTurn (datagram: Datagram, place: string): Promise<SendOutcome> {
      const before = turns.get(place)
      let end: () => void = () => {}
      const turn = new Promise<void>((resolve) => { end = resolve })
      const handedOver = (): void => {
        end()
        if (turns.get(place) === turn) turns.delete(place)
      }
      turns.set(place, turn)
      try {
        return await authorisedSend(key, socket, datagram, before, handedOver)
      } finally {
        // One that was refused has its turn over only after those before it, or a later one would pass them.
        // orivon:floating-ok -- a turn is only ever resolved
        if (before === undefined) handedOver(); else void before.then(handedOver)
      }
    }

    return async (datagram) => {
      const discovered = socket.discovering.send(datagram)
      if (discovered !== undefined) return await discovered
      const place = `${datagram.address} ${datagram.port}`
      return await ((turns.has(place) ? undefined : sendAtOnce(key, socket, datagram)) ?? inTurn(datagram, place))
    }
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
    const own = route === undefined && ways?.carries(key) === true ? ways : undefined
    const since = own?.now()
    const { grant: current, ranges } = bindGrantFor(ledger, key, 'udp.bind', scope, opts.port)
    const reuse = opts.reuseAddress === true
    if (reuse) discovery.checkReuse(key, scope, opts.port)
    // A port Orivon's own listeners hold, the port kept closed, or a listener of another principal holds is taken, to the adapter's bind loop, as one another program holds is: nothing is bound there.
    // A port an integration's declaration lists and nothing has opened is not taken: a declaration holds nothing for a bind. Every check below runs for a taken port as for any other.
    const taken = takenPorts(deps, sockets, key)
    // A datagram socket can send anywhere, and carries nothing beyond this computer once its route has changed: it is closed then, whatever its scope.
    const stillRouted = sameWay(deps.routeFor, { key, way, route, endsWithRoute: true })

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      let bound: BoundUdpSocket
      /** Whether no socket of this computer is held, since the system may send connections through a proxy (../system-proxy/dns-datagrams.ts). */
      let unbound = false
      let address: string | undefined
      /** Forgets this socket's hold on its port. */
      let forget = (): void => {}
      try {
        // A bind names no destination to probe (../policy/proxy-guard.ts's
        // own doc on GENERIC_PROXY_PROBE_URL) -- T20 still applies: a raw
        // listening socket is reachable however the person's traffic is
        // routed, proxy or not.
        unbound = own !== undefined && await own.behindProxy()
        if (route === undefined && own === undefined && await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) {
          throw fail('denied', 'a system proxy is configured; udp.bind refuses to bypass it')
        }
        // The stand-in holds no address of this computer and no port to share.
        if (unbound && (literal !== undefined || reuse)) throw fail('denied', 'a system proxy is configured; no address or shared port of this computer is opened beside it')
        if (signal.aborted) throw fail('revoked', 'the grant authorising this bind was withdrawn')
        assertSameWay(stillRouted)
        // After the proxy: behind one, no answer may say which addresses this computer has (./net-local-addresses.ts).
        address = allowedAddress(scope, literal, key, deps)
        // Before the bind, as a listener's (./net-listen.ts): an origin at its allowance opens no socket it must then release (`acquire` stays the authority).
        assertSocketRoom(handleTable, key, socketAllowance(key))
        // On a route the socket itself reaches this computer alone, which no translator stands before, so its look-up is not made.
        const bindWith = route === undefined && deps.nodeWay?.applies(key) === true ? deps.nodeWay.bind : deps.bind
        if (unbound && own !== undefined) {
          bound = own.datagrams(key, ranges)
        } else if (reuse) {
          // `reuseAddress` shares with programs, never between principals: another's port answers as a taken one does.
          if (landedOnTaken(deps, sockets, opts.port, key)) throw heldPortRefusal()
          // A shared port is named outright, so it is claimed before the bind, and two principals cannot take it at once.
          // What this one held already is asked first, so the claim is not read as a port it had on IPv4.
          const before = sockets.ownIpv4(key, opts.port)
          forget = sockets.add(key, opts.port, undefined, { family, scope, address })
          bound = await bindWith(ranges, signal, scope, taken, family, () => before, address, true)
        } else {
          bound = await bindWith(ranges, signal, scope, taken, ...familyArgument(family, (port) => sockets.ownIpv4(key, port), address))
        }
      } catch (error) {
        forget()
        throw mapIoError(error, 'net')
      }

      if (signal.aborted) {
        // Same reasoning as `connect`'s: `acquire` would refuse this, but its
        // cleanup releases with 'failed' -- silent, and wrong for a socket
        // that is actually bound and holding a port.
        forget()
        await bound.destroy('revoked')
        throw fail('revoked', 'the grant authorising this bind was withdrawn')
      }
      // The adapter skips a taken port, but the taken ports can change while it picks, and an adapter that did not skip one would leave a socket there: a socket that landed on a taken port
      // is closed at once and refused as a taken port is, never registered or handed back.
      // A check that throws closes the socket too: it is bound, and nothing else holds it.
      let landedHeld: boolean
      try {
        landedHeld = !unbound && landedOnTaken(deps, sockets, bound.localPort, key)
      } catch (error) {
        forget()
        await bound.destroy('failed')
        throw error
      }
      if (landedHeld) {
        forget()
        await bound.destroy('failed')
        throw heldPortRefusal()
      }

      if (stillRouted?.() === false) {
        forget()
        await bound.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while binding')
      }

      const routing = route === undefined ? undefined : routeBoundUdp(bound)
      const discovering = discovery.forSocket({ origin: key, way, scope, reuse, bound })
      const socket = routing?.socket ?? bound
      const entry = handleTable.acquire({
        origin: key,
        kind: 'udpSocket',
        authorisedBy: { by: 'grant', grantId: current.id },
        // Forgotten from the resource's own teardown, which every close path reaches, and once the socket has closed (a routed socket closes its route's channel first): while it is still bound its
        // port stays taken and held against the datagrams of the integration that declared it. A teardown that fails forgets it too, so no path leaves a port recorded that nothing holds.
        destroy: async (reason) => { discovering.dispose(); try { await socket.destroy(reason) } finally { forget() } },
        socketLimit: socketAllowance(key),
        stillCovered: (patterns) => checkBind(patterns, bound.localPort).allowed,
        ...(stillRouted === undefined ? {} : { stillRouted })
      })
      // A stand-in holds no port, so none is recorded as held; a shared one was before the bind.
      if (!unbound && !reuse) forget = sockets.add(key, bound.localPort, undefined, { family, scope, address })
      discovering.attach(entry.id)
      if (own !== undefined && since !== undefined) own.keep({ closed: entry.closed, end: () => { handleTable.fail(key, entry.id, 'unreachable') } }, since)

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
        send: createSender(key, { rawSend: socket.send, family, routing, unbound, way, discovering }),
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
