// `orivon.net.listen` and `orivon.net.listenSecure`, split out of ./net.ts along
// Rule 2's seam: a listener produces a STREAM of further handles rather than
// being one socket itself, unlike `udpBind` (./net-udp.ts). The grant choice
// they share is in ./net-bind-grant.ts. The two differ in one call, which
// listener `deps` opens, and in what each accepted connection carries; the
// grant check, the refusals, the handle and its accounting are one
// implementation (`openListener`). Takes the broker's own state, like
// ./net.ts, and holds none.

import type { AcceptedHandshake, BindScope, IpFamily, SecureListenOptions } from '../../contracts/index.js'
import type { HandleTable } from '../handles/handles.js'
import type { DestroyResource, FailableTcpServer, FailableTcpSocket, HandleEntry } from '../handles/handle-contracts.js'
import type { GrantLedger } from '../grants/grant-ledger.js'
import { fail } from '../errors.js'
import { mapIoError } from '../io-errors.js'
import { MOVED_PORT_RANGES } from './package-ports.js'
import type { PackagePorts } from './package-ports.js'
import { checkBind } from '../policy/bind.js'
import type { TakenPort } from '../policy/bind.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import { bindGrantFor, familyArgument, heldPortRefusal, landedOnTaken, requestedScope, takenAsWell, takenPorts } from './net-bind-grant.js'
import { allowedAddress, requestedBind } from './chosen-endpoint.js'
import { assertSocketRoom } from './socket-room.js'
import type { ListenerRegistry } from './listener-registry.js'
import type { IntegrationWays } from '../system-proxy/integration-ways.js'
import type {
  AcceptedSecureDialed, CreateBrokerOptions, DialedSocket, FailableSecureTcpServer, ListenedSecureServer
} from '../broker-contracts.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import type { CallWay } from '../route/provider.js'
import type { WaitingConnections } from '../listen-contracts.js'
import { createWaitingRoom } from './waiting-room.js'

export interface ListenOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  readonly socketAllowance: (origin: string) => number
  /** Where each successful `listen` is recorded for `web.embed`'s local pattern (ADR-0047), at either scope. */
  readonly listeners: ListenerRegistry
  /** The ports other principals' connections leave from (./chosen-endpoint.ts), which the system may let a listener sit beside. */
  readonly leaving: ListenerRegistry
  /** Which declared ports move when another program holds them (./package-ports.ts). */
  readonly packagePorts: PackagePorts
  /** ./net.ts's own wrapper, shared so an accepted connection gets the same handle-table escape hatches a dialled one does (Rule 3). */
  readonly toFailableSocket: (key: string, entry: HandleEntry, socketFields: Omit<DialedSocket, 'destroy'>) => FailableTcpSocket
  /** ./net.ts's own: how an integration on no tunnel leaves this computer. */
  readonly ways?: IntegrationWays | undefined
}

/** What a listener `deps` opened: both `ListenedServer` and `ListenedSecureServer` fit, as `S` is what each connection is. */
interface OpenedListener<S extends DialedSocket> {
  readonly localAddress: string
  readonly localPort: number
  accept: () => Promise<S | null>
  readonly destroy: DestroyResource
  readonly waiting?: WaitingConnections
}

const NO_PORTS: ReadonlySet<number> = new Set()

/** What `openListener` hands back: the handle, whose connections carry `S`'s extra fields (the handshake, for a secure one). */
type OpenedServer<S extends DialedSocket> = Omit<FailableTcpServer, 'connections'> & {
  readonly connections: ReadableStream<FailableTcpSocket & Omit<S, keyof DialedSocket>>
}

export interface Listeners {
  readonly listen: (origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }, way?: CallWay) => Promise<FailableTcpServer>
  readonly listenSecure: (origin: string, opts: SecureListenOptions, way?: CallWay) => Promise<FailableSecureTcpServer>
}

export function createListen ({ deps, handleTable, ledger, canonical, socketAllowance, listeners, leaving, packagePorts, toFailableSocket, ways }: ListenOptions): Listeners {
  const waitingRoom = createWaitingRoom(handleTable)

  /**
   * `checkBind` is shared with `udpBind` (./net-udp.ts) -- its own header has
   * always anticipated a second caller (policy/bind.ts). What differs from
   * `udpBind` is everything downstream of the check: a listener produces a
   * STREAM of further handles rather than being one itself.
   *
   * `start` opens the listener (`deps.listen`, or `deps.listenSecure` with the
   * app's credentials), given the ports it must treat as taken; `track`, when given,
   * registers it somewhere else that must forget it on every close path, returning
   * the forget.
   */
  async function openListener<S extends DialedSocket> (
    origin: string,
    opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string },
    method: 'net.listen' | 'net.listenSecure',
    start: (ranges: Parameters<CreateBrokerOptions['listen']>[0], signal: AbortSignal, scope: BindScope, taken: TakenPort | undefined, family: IpFamily, address: string | undefined) => Promise<OpenedListener<S>>,
    way: CallWay | undefined,
    track?: (listened: OpenedListener<S>, scope: BindScope) => () => void
  ): Promise<OpenedServer<S>> {
    const key = canonical(origin)

    // `scope` picks the grants that may authorise the call (./net-bind-grant.ts)
    // and the interface `start` opens: `'local'` is loopback only, and
    // only `'network'` reaches other devices.
    const scope = requestedScope(opts.scope, method)
    const { family, literal } = requestedBind(opts, method)
    // A route gives no address others can reach, so a routed app listens on
    // loopback only; its own pages and listeners need nothing more.
    const route = deps.routeFor?.(key, way)
    const routed = route !== undefined
    if (routed && scope === 'network') throw fail('denied', 'a routed app cannot listen on a network-reachable socket')
    const own = !routed && ways?.carries(key) === true ? ways : undefined
    const since = own?.now()
    const { grant: current, ranges } = bindGrantFor(ledger, key, 'tcp.listen', scope, opts.port)
    // A port Orivon's own listeners hold, the port kept closed, or a listener of another principal holds is taken, to the adapter's bind loop, as one another program holds is: nothing is listened on there.
    // A port an integration's declaration lists and nothing has opened is not taken: a declaration holds nothing for a bind. Every check below runs for a taken port as for any other.
    // So is one another principal's connection leaves from, which the system may let this listener sit beside.
    const taken = takenPorts(deps, listeners, key, leaving)
    // A loopback listener hears only this computer, so a route has nothing to say about it.
    const stillRouted = scope === 'network' ? sameWay(deps.routeFor, { key, way, route }) : undefined

    // A plain loopback listener on the one port its package declares and dials may be given another (./package-ports.ts), on a route or not: it hears only this computer.
    const movable = method === 'net.listen' && scope === 'local' && family === 'ipv4' && literal === undefined

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      let listened: OpenedListener<S>
      let movedFrom: number | undefined
      let address: string | undefined
      let proxyPorts: ReadonlySet<number>
      try {
        // T20, for a listener other devices reach. One on loopback is reached from this computer alone and sends nothing of its own,
        // so nothing of it could go round a proxy: an app shows its own page there, and a node serves its reads.
        const behindProxy = async (): Promise<boolean> => own === undefined ? await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL) : await own.behindProxy()
        if (!routed && scope === 'network' && await behindProxy()) {
          throw fail('denied', 'a system proxy is configured; a listener other devices reach would go round it')
        }
        // The port of the person's own proxy is taken while its program is down as well: a listener there is sent what other programs hand the proxy.
        proxyPorts = await deps.proxyPorts?.() ?? NO_PORTS
        if (signal.aborted) throw fail('revoked', 'the grant authorising this listen was withdrawn')
        assertSameWay(stillRouted)
        // After the proxy: behind one, no answer may say which addresses this computer has (./net-local-addresses.ts).
        address = allowedAddress(scope, literal, key, deps)
        // Before `start`, which parses a secure listener's credentials on the broker's thread: an origin at its allowance
        // spends none of that, and binds nothing it must then release (`acquire` stays the authority).
        assertSocketRoom(handleTable, key, socketAllowance(key))
        // The package's listener on this port is elsewhere already: the port is in use, whoever has let go of it since.
        if (packagePorts.movedFrom(key, opts.port) !== undefined) throw heldPortRefusal()
        const inUse = takenAsWell(taken, proxyPorts)
        try {
          listened = await start(ranges, signal, scope, inUse, family, address)
        } catch (error) {
          // Moved only where a program outside this browser holds it: a port taken for another principal, or one a principal of this browser listens on, is answered as it is.
          const ours = inUse?.(opts.port) === true || listeners.portsOf(() => true).has(opts.port)
          if (!movable || ours || (mapIoError(error, 'net') as { platformCode?: unknown }).platformCode !== 'EADDRINUSE' || !packagePorts.movable(key, opts.port)) throw error
          // `ownLoopbackPort` read for no caller holds every declared range as well as the browser's own ports.
          listened = await start(MOVED_PORT_RANGES, signal, scope, (port) => port === opts.port || inUse?.(port) === true || deps.ownLoopbackPort?.(port, '') === true, family, address)
          movedFrom = opts.port
        }
      } catch (error) {
        throw mapIoError(error, 'net')
      }

      if (signal.aborted) {
        // Same reasoning as `connect`'s and `udpBind`'s: `acquire` would
        // refuse this, but its cleanup releases with 'failed' -- silent, and
        // wrong for a listener that is actually bound and holding a port.
        await listened.destroy('revoked')
        throw fail('revoked', 'the grant authorising this listen was withdrawn')
      }
      // The adapter skips a taken port, but the taken ports can change while it picks, and an adapter that did not skip one would leave a listener there: a listener that landed on a
      // taken port is closed at once and refused as a taken port is, and it is never registered or handed back.
      // A check that throws closes the listener too: it is bound, and nothing else holds it.
      let landedHeld: boolean
      try {
        landedHeld = proxyPorts.has(listened.localPort) || landedOnTaken(deps, listeners, listened.localPort, key, leaving)
      } catch (error) {
        await listened.destroy('failed')
        throw error
      }
      if (landedHeld) {
        await listened.destroy('failed')
        throw heldPortRefusal()
      }

      if (stillRouted?.() === false) {
        await listened.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while listening')
      }

      // Forgotten from the resource's own teardown, which every close path
      // reaches (`close`, a revoked or narrowed grant, `fail`), so no path
      // can leave a port registered that nothing holds.
      const forgets: Array<() => void> = []
      // Two listens of the port may have moved at once: the second is a port in use.
      if (movedFrom !== undefined && packagePorts.movedFrom(key, movedFrom) !== undefined) {
        await listened.destroy('failed')
        throw heldPortRefusal()
      }
      const port = movedFrom ?? listened.localPort
      const entry = handleTable.acquire({
        origin: key,
        kind: 'tcpServer',
        authorisedBy: { by: 'grant', grantId: current.id },
        destroy: async (reason) => {
          for (const forget of forgets) forget()
          await listened.destroy(reason)
        },
        socketLimit: socketAllowance(key),
        stillCovered: (patterns) => checkBind(patterns, port).allowed,
        ...(stillRouted === undefined ? {} : { stillRouted })
      })
      if (listened.waiting !== undefined) forgets.push(waitingRoom.add(key, listened.waiting))
      // Before the listener is announced: who reads the port on that announcement finds where it went.
      if (movedFrom !== undefined) {
        forgets.push(packagePorts.record(key, movedFrom, listened.localPort))
        console.log('[broker] another program holds a port a package declares: its listener took another')
      }
      forgets.push(listeners.add(key, listened.localPort, () => { handleTable.fail(key, entry.id, 'denied') }, { family, scope, address }))
      if (track !== undefined) forgets.push(track(listened, scope))
      // One the network reaches was opened because no proxy applied: it goes when one appears, and what listens on loopback stays.
      if (own !== undefined && since !== undefined && scope === 'network') own.keep({ closed: entry.closed, end: () => { handleTable.fail(key, entry.id, 'unreachable') } }, since)

      // `highWaterMark: 0`: handle-contracts.md's "TcpServer" section --
      // "the broker never pre-accepts a connection the app has not asked for
      // by reading. Each read accepts exactly one pending connection." WHATWG
      // streams call `pull()` on demand once a reader's `read()` finds the
      // internal queue empty, which is exactly once per app read at hwm 0 --
      // no explicit queuing strategy needed for a one-item-per-pull stream.
      const connections = new ReadableStream<FailableTcpSocket & Omit<S, keyof DialedSocket>>({
        async pull (controller) {
          // One pull must end with an enqueue, a close or an error: the accept
          // pump keeps a single read pending and a stream never calls pull()
          // again for a read it has already been asked to serve.
          for (;;) {
            let accepted: S | null
            try {
              accepted = await listened.accept()
            } catch (error) {
              // ListenedServer.accept's own doc: rejects for an ABRUPT close
              // reason, which is exactly this stream's revoked/failed case.
              controller.error(mapIoError(error, 'net'))
              return
            }
            if (accepted === null) {
              // A graceful close ('closed'/'sessionEnded') -- ListenedServer's
              // own contract for what null means.
              controller.close()
              return
            }

            const { destroy, ...landed } = accepted
            // The page is told the port it asked for.
            const socketFields = movedFrom === undefined ? landed : { ...landed, localPort: movedFrom }
            try {
              const childEntry = handleTable.acquireDerived({
                origin: key,
                kind: 'tcpSocket',
                parentId: entry.id,
                destroy,
                socketLimit: socketAllowance(key)
              })
              // `toFailableSocket` spreads the fields it is given, so what a
              // secure connection carries beyond a plain one's (its handshake)
              // rides along: `Omit<S, ...>` says so for the types, which cannot.
              controller.enqueue(toFailableSocket(key, childEntry, socketFields as Omit<DialedSocket, 'destroy'>) as FailableTcpSocket & Omit<S, keyof DialedSocket>)
              return
            } catch {
              // The server's own grant was revoked, or this origin's socket
              // budget is exhausted, in the window between accept() resolving
              // and registration. `acquireDerived` has already destroyed this
              // one connection; dropping it rather than erroring the whole
              // stream matches `authorisedSend`'s own reasoning for udp.send
              // (A87), and the loop takes the next peer for the same read. A
              // revoked server ends the loop through `accept`.
            }
          }
        }
      }, { highWaterMark: 0 })

      return {
        connections,
        localAddress: listened.localAddress,
        localPort: port,
        id: entry.id,
        closed: entry.closed,
        close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
        fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
        onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) }
      }
    })
  }

  const ownPort = (origin: string) => (port: number): BindScope | undefined => listeners.ownIpv4(canonical(origin), port)

  return {
    listen: async (origin, opts, way) => await openListener(origin, opts, 'net.listen', async (ranges, signal, scope, taken, family, address) => await deps.listen(ranges, signal, scope, taken, ...familyArgument(family, ownPort(origin), address)), way),
    // The credentials ride only in `held`, which the one call to `start` empties: from then on the TLS context `deps.listenSecure` builds from them holds them, and nothing here.
    listenSecure: async (origin, { port, scope, family, address, ...tls }, way) => {
      let held: typeof tls | undefined = tls
      return await openListener<AcceptedSecureDialed>(
        origin,
        { port, ...(scope === undefined ? {} : { scope }), ...(family === undefined ? {} : { family }), ...(address === undefined ? {} : { address }) },
        'net.listenSecure',
        async (ranges, signal, bindScope, taken, bindFamily, bindAddress) => {
          const given = held as typeof tls
          held = undefined
          return await deps.listenSecure(ranges, signal, bindScope, given, taken, ...familyArgument(bindFamily, ownPort(origin), bindAddress))
        },
        way,
        (listened, bindScope) => listeners.addSecure(canonical(origin), { port: listened.localPort, scope: bindScope, facts: (listened as ListenedSecureServer).facts })
      ) as FailableSecureTcpServer
    }
  }
}
