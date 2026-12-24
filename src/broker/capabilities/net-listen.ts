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
import { checkBind } from '../policy/bind.js'
import { GENERIC_PROXY_PROBE_URL } from '../policy/proxy-guard.js'
import { bindGrantFor, familyArgument, requestedScope } from './net-bind-grant.js'
import { allowedAddress, assertPortFree, holdsIpv4Loopback, requestedBind } from './chosen-endpoint.js'
import { assertSocketRoom } from './socket-room.js'
import { createHeldPorts } from './held-ports.js'
import type { ListenerRegistry } from './listener-registry.js'
import type {
  AcceptedSecureDialed, CreateBrokerOptions, DialedSocket, FailableSecureTcpServer, ListenedSecureServer
} from '../broker-contracts.js'
import { assertSameWay, sameWay } from './net-reroute.js'
import type { CallWay } from '../route/provider.js'

export interface ListenOptions {
  readonly deps: CreateBrokerOptions
  readonly handleTable: HandleTable
  readonly ledger: GrantLedger
  readonly canonical: (origin: string) => string
  readonly socketAllowance: (origin: string) => number
  /** Where each successful `listen` is recorded for `web.embed`'s local pattern (ADR-0047), at either scope. */
  readonly listeners: ListenerRegistry
  /** Every TCP port an origin holds, so no other origin takes it (./chosen-endpoint.ts). */
  readonly tcpPorts: ListenerRegistry
  /** ./net.ts's own wrapper, shared so an accepted connection gets the same handle-table escape hatches a dialled one does (Rule 3). */
  readonly toFailableSocket: (key: string, entry: HandleEntry, socketFields: Omit<DialedSocket, 'destroy'>) => FailableTcpSocket
}

/** What a listener `deps` opened: both `ListenedServer` and `ListenedSecureServer` fit, as `S` is what each connection is. */
interface OpenedListener<S extends DialedSocket> {
  readonly localAddress: string
  readonly localPort: number
  accept: () => Promise<S | null>
  readonly destroy: DestroyResource
}

/** What `openListener` hands back: the handle, whose connections carry `S`'s extra fields (the handshake, for a secure one). */
type OpenedServer<S extends DialedSocket> = Omit<FailableTcpServer, 'connections'> & {
  readonly connections: ReadableStream<FailableTcpSocket & Omit<S, keyof DialedSocket>>
}

export interface Listeners {
  readonly listen: (origin: string, opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }, way?: CallWay) => Promise<FailableTcpServer>
  readonly listenSecure: (origin: string, opts: SecureListenOptions, way?: CallWay) => Promise<FailableSecureTcpServer>
}

export function createListen ({ deps, handleTable, ledger, canonical, socketAllowance, listeners, tcpPorts, toFailableSocket }: ListenOptions): Listeners {
  // Every TCP listener, whatever its IP version; `listeners` has only those a page may load from.
  const held = createHeldPorts()

  /**
   * `checkBind` is shared with `udpBind` (./net-udp.ts) -- its own header has
   * always anticipated a second caller (policy/bind.ts). What differs from
   * `udpBind` is everything downstream of the check: a listener produces a
   * STREAM of further handles rather than being one itself.
   *
   * `start` opens the listener (`deps.listen`, or `deps.listenSecure` with the
   * app's credentials); `track`, when given, registers it somewhere else that
   * must forget it on every close path, returning the forget.
   */
  async function openListener<S extends DialedSocket> (
    origin: string,
    opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string },
    method: 'net.listen' | 'net.listenSecure',
    start: (ranges: Parameters<CreateBrokerOptions['listen']>[0], signal: AbortSignal, scope: BindScope, family: IpFamily, address: string | undefined) => Promise<OpenedListener<S>>,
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
    const { grant: current, ranges } = bindGrantFor(ledger, key, 'tcp.listen', scope, opts.port)
    // A loopback listener hears only this computer, so a route has nothing to say about it.
    const stillRouted = scope === 'network' ? sameWay(deps.routeFor, { key, way, route }) : undefined

    return await handleTable.run(key, { on: 'grant', grantId: current.id }, async (signal) => {
      let listened: OpenedListener<S>
      let address: string | undefined
      try {
        // T20, as `udpBind`'s own check (./net-udp.ts).
        if (!routed && await deps.proxyConfigured(GENERIC_PROXY_PROBE_URL)) {
          throw fail('denied', 'a system proxy is configured; tcp.listen refuses to bypass it')
        }
        if (signal.aborted) throw fail('revoked', 'the grant authorising this listen was withdrawn')
        assertSameWay(stillRouted)
        // After the proxy: behind one, no answer may say which addresses this computer has (./net-local-addresses.ts).
        address = allowedAddress(scope, literal, key, deps)
        // Before `start`, which parses a secure listener's credentials on the broker's thread: an origin at its allowance
        // spends none of that, and binds nothing it must then release (`acquire` stays the authority).
        assertSocketRoom(handleTable, key, socketAllowance(key))
        // Without the ports other sites' connections leave from, which the system may let this one listen on beside them.
        const free = held.free(key, ranges, tcpPorts.heldByOthers(key))
        listened = await start(free, signal, scope, family, address)
        // Asked again: one may have taken the port meanwhile.
        try {
          assertPortFree(tcpPorts, key, listened.localPort, deps)
        } catch (error) {
          await listened.destroy('aborted')
          throw error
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

      if (stillRouted?.() === false) {
        await listened.destroy('revoked')
        throw fail('revoked', 'the way this origin reaches the network changed while listening')
      }

      // Forgotten from the resource's own teardown, which every close path
      // reaches (`close`, a revoked or narrowed grant, `fail`), so no path
      // can leave a port registered that nothing holds.
      const forgets: Array<() => void> = []
      try {
        forgets.push(held.hold(key, listened.localPort, family, scope, address))
      } catch (error) {
        await listened.destroy('failed')
        throw error
      }
      const entry = handleTable.acquire({
        origin: key,
        kind: 'tcpServer',
        authorisedBy: { by: 'grant', grantId: current.id },
        destroy: async (reason) => {
          for (const forget of forgets) forget()
          await listened.destroy(reason)
        },
        socketLimit: socketAllowance(key),
        stillCovered: (patterns) => checkBind(patterns, listened.localPort).allowed,
        ...(stillRouted === undefined ? {} : { stillRouted })
      })
      // Only a listener that holds the port on `127.0.0.1`: a page may load from
      // there what its own listener serves (`web.embed`, its media), and one on
      // IPv6 or on another address leaves it to whoever else holds it.
      if (holdsIpv4Loopback(family, address)) forgets.push(listeners.add(key, listened.localPort))
      forgets.push(tcpPorts.add(key, listened.localPort))
      if (track !== undefined) forgets.push(track(listened, scope))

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

            const { destroy, ...socketFields } = accepted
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
        localPort: listened.localPort,
        id: entry.id,
        closed: entry.closed,
        close: async (): Promise<void> => { await handleTable.release(key, entry.id) },
        fail: (code, platformCode) => { handleTable.fail(key, entry.id, code, platformCode) },
        onUnlink: (listener) => { handleTable.onUnlink(key, entry.id, listener) }
      }
    })
  }

  const ownPort = (origin: string) => (port: number): BindScope | undefined => held.ownIpv4(canonical(origin), port)

  return {
    listen: async (origin, opts, way) => await openListener(origin, opts, 'net.listen', async (ranges, signal, scope, family, address) => await deps.listen(ranges, signal, scope, ...familyArgument(family, ownPort(origin), address)), way),
    // The credentials ride only in `held`, which the one call to `start` empties: from then on the TLS context `deps.listenSecure` builds from them holds them, and nothing here.
    listenSecure: async (origin, { port, scope, family, address, ...tls }, way) => {
      let held: typeof tls | undefined = tls
      return await openListener<AcceptedSecureDialed>(
        origin,
        { port, ...(scope === undefined ? {} : { scope }), ...(family === undefined ? {} : { family }), ...(address === undefined ? {} : { address }) },
        'net.listenSecure',
        async (ranges, signal, bindScope, bindFamily, bindAddress) => {
          const given = held as typeof tls
          held = undefined
          return await deps.listenSecure(ranges, signal, bindScope, given, ...familyArgument(bindFamily, ownPort(origin), bindAddress))
        },
        way,
        (listened, bindScope) => listeners.addSecure(canonical(origin), { port: listened.localPort, scope: bindScope, facts: (listened as ListenedSecureServer).facts })
      ) as FailableSecureTcpServer
    }
  }
}
