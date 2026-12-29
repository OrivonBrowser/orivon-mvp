// net.connect / connectSecure / udpBind / listen / close / setNoDelay /
// setKeepAlive, split out of ../ipc.ts's dispatch() switch under
// code-guidelines.md Rule 2 -- see ./app.ts's header for the seam
// this and its siblings share. Also owns deliverTcpSocket, the byte-pump
// wiring net.connect and net.connectSecure share (code-guidelines.md Rule
// 3): only they need it. net.listen's and net.listenSecure's own delivery helper, deliverTcpServer,
// lives in ../relay/server.ts beside the relay it wires rather than here --
// see that file's own doc for why.

import { fail } from '../../errors.js'
import type { Broker, FailableSecureTcpSocket } from '../../broker-contracts.js'
import type { FailableTcpSocket } from '../../handles/handle-contracts.js'
import type { CallWay } from '../../route/provider.js'
import type { BindScope, IpFamily, SecureHandshake, UdpMulticast } from '../../../contracts/index.js'
import { parseGroupParams, parseMulticastInterfaceParams, parseMulticastLoopbackParams } from '../multicast-params.js'
import { parseSecureConnectParams } from '../secure-connect-params.js'
import { parseSecureListenParams } from '../secure-listen-params.js'
import { createSocketRelay } from '../relay/socket.js'
import { createDatagramRelay } from '../relay/datagram.js'
import { deliverPort } from '../relay/deliver-port.js'
import { deliverTcpServer } from '../relay/server.js'
import {
  isNetCancelParams, isNetCloseParams, isNetConnectParams, isNetLookupParams, isNetResolveParams, isNetSetKeepAliveParams, isNetSetNoDelayParams,
  isNetUdpBindParams
} from '../ipc-validation.js'
import type { NetUdpBindParams } from '../ipc-validation.js'
import type { ControlMethod } from '../ipc-validation.js'
import type { ControlEvent, PortTransport, SocketDescriptor, UdpSocketDescriptor } from '../relay/port-transport.js'
import { LIMITS } from '../../../contracts/index.js'

/** The `net.*` slice of `ControlMethod` -- see ./app.ts's own `AppControlMethod` for why this is derived rather than retyped. */
export type NetControlMethod = Extract<ControlMethod, `net.${string}`>
export function isNetControlMethod (method: ControlMethod): method is NetControlMethod {
  return method.startsWith('net.')
}

type MulticastMethod = Extract<NetControlMethod, 'net.udpJoinGroup' | 'net.udpLeaveGroup' | 'net.udpMulticastInterface' | 'net.udpMulticastLoopback'>

/**
 * Everything net.connect and net.connectSecure share once the broker has
 * already handed back an acquired `FailableTcpSocket`: mint a port pair,
 * wire the byte-pump relay, deliver the port to the calling frame (or
 * abandon and release the handle if that fails), and return the plain
 * descriptor. The two control methods differ only in WHICH broker method
 * produced `socket` and which grant authorised it -- both dead ends by the
 * time this runs -- so this is one implementation of "wire an acquired TCP
 * socket to the renderer", not two copies drifting apart
 * (code-guidelines.md Rule 3).
 */
async function deliverTcpSocket (
  origin: string,
  socket: FailableTcpSocket,
  event: ControlEvent,
  transport: PortTransport
): Promise<SocketDescriptor> {
  const pair = transport.createPortPair()
  // Owns everything mechanical about relaying this socket's bytes in
  // both directions, registering it for net.close, and releasing it
  // exactly once -- see ../relay/socket.ts. What stays here is only
  // what is security-relevant: the transport check above, the origin
  // re-derivation below, and the port delivery itself.
  const relay = createSocketRelay({
    origin,
    socket,
    port: pair.port1,
    registry: transport.registry,
    readWindowBytes: LIMITS.readWindowBytes,
    writeWindowBytes: LIMITS.writeWindowBytes
  })

  // If the port never reaches the frame, the app never learns this
  // socket's id -- the descriptor below is not returned -- so it can
  // never call net.close for it either. Releasing it here is the only
  // remaining chance: handle-contracts.ts's destroy rule is that a
  // resource is released exactly once, ALWAYS, "including when the
  // acquisition that would have registered the handle is itself
  // refused... otherwise one fd leaks per attempt against a limit an
  // attacker can hit in a loop". A frame that navigated or was disposed
  // between this request and this line is ordinary, not adversarial.
  const abandon = async (reason: string): Promise<never> => {
    // stop(), not a bare cleanup(): cleanup() alone unregisters and closes
    // the port but leaves the pump free to still be mid-pumpLoop, reading
    // the OS socket and posting to a port that was just closed.
    relay.stop('internal')
    try {
      await socket.close()
    } catch {
      // The handle table is the owner of record and has already been told
      // to release; a failure here leaves nothing further to do.
    }
    throw fail('internal', reason)
  }

  await (transport.deliver ?? deliverPort)({
    origin,
    handleId: socket.id,
    frame: event.senderFrame,
    port2: pair.port2,
    abandon
  })

  return {
    id: socket.id,
    remoteAddress: socket.remoteAddress,
    remotePort: socket.remotePort,
    localAddress: socket.localAddress,
    localPort: socket.localPort
  }
}

/** Just the handshake facts, picked rather than spread: the socket also carries streams and functions, which cannot clone. */
function handshakeOf (socket: FailableSecureTcpSocket): SecureHandshake {
  const { authorized, authorizationError, alpnProtocol, peerCertificate } = socket
  return authorizationError === undefined
    ? { authorized, alpnProtocol, peerCertificate }
    : { authorized, authorizationError, alpnProtocol, peerCertificate }
}

/** `options` plus the page's cancel signal, left out rather than set to undefined when there is none. */
function withSignal<T extends object> (options: T, signal: AbortSignal | undefined): T & { signal?: AbortSignal } {
  return signal === undefined ? options : { ...options, signal }
}

/** A dial the page abandoned in the moment between the broker finishing it and this reply: close the socket instead of delivering it. */
async function refuseIfAbandoned (socket: FailableTcpSocket, dialAbandoned: AbortSignal | undefined): Promise<void> {
  if (dialAbandoned?.aborted !== true) return
  await socket.close().catch(() => {})
  throw fail('closed', 'the app abandoned this connection attempt')
}

/** A validated bind payload as the broker takes it: what the app omitted is left out, not set to undefined. */
function bindOptions ({ port, scope, family, address }: NetUdpBindParams): { port: number, scope?: BindScope, family?: IpFamily, address?: string } {
  return { port, ...(scope === undefined ? {} : { scope }), ...(family === undefined ? {} : { family }), ...(address === undefined ? {} : { address }) }
}

/** `id`'s multicast controls, when `origin` holds that UDP socket. One answer for a stranger's id and a closed one. */
function multicastOf (transport: PortTransport | undefined, origin: string, id: string): UdpMulticast | undefined {
  const entry = transport?.registry.get(origin, id)
  return entry?.kind === 'udp' ? entry.multicast : undefined
}

async function dispatchMulticast (origin: string, method: MulticastMethod, payload: unknown, transport: PortTransport | undefined): Promise<undefined> {
  const gone = (): Error => fail('closed', 'no open UDP socket has this id')
  const invalid = (): Error => fail('invalid', `${method}: the arguments are not the shape it takes`)
  if (method === 'net.udpMulticastInterface') {
    const params = parseMulticastInterfaceParams(payload)
    if (params === null) throw invalid()
    const socket = multicastOf(transport, origin, params.id)
    if (socket?.setMulticastInterface === undefined) throw gone()
    await socket.setMulticastInterface(params.address)
  } else if (method === 'net.udpMulticastLoopback') {
    const params = parseMulticastLoopbackParams(payload)
    if (params === null) throw invalid()
    const socket = multicastOf(transport, origin, params.id)
    if (socket?.setMulticastLoopback === undefined) throw gone()
    await socket.setMulticastLoopback(params.on)
  } else {
    const params = parseGroupParams(payload)
    if (params === null) throw invalid()
    const socket = multicastOf(transport, origin, params.id)
    // Leaving a group of a socket that is gone is already done.
    if (method === 'net.udpLeaveGroup') await socket?.leaveGroup?.(params.group, params.options)
    else if (socket?.joinGroup === undefined) throw gone()
    else await socket.joinGroup(params.group, params.options)
  }
  return undefined
}

/** `net.*`'s dispatch cases, unchanged from ../ipc.ts's own switch. */
export async function dispatchNet (
  broker: Pick<Broker, 'net'>,
  origin: string,
  method: NetControlMethod,
  payload: unknown,
  event: ControlEvent,
  transport: PortTransport | undefined,
  /** Aborts when the page cancels this `net.connect`, `net.connectSecure` or `net.resolve` request (../pending-dials.ts). */
  dialAbandoned?: AbortSignal,
  /** How the calling page leaves: every call that opens a socket or asks for a name goes with it. */
  way?: CallWay
): Promise<unknown> {
  switch (method) {
    case 'net.connect': {
      if (!isNetConnectParams(payload)) throw fail('invalid', 'net.connect requires { host: string, port: number }')
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const socket = await broker.net.connect(origin, withSignal({ host: payload.host, port: payload.port, ...(payload.localPort === undefined ? {} : { localPort: payload.localPort }) }, dialAbandoned), way)
      await refuseIfAbandoned(socket, dialAbandoned)
      return await deliverTcpSocket(origin, socket, event, transport)
    }
    // A SIBLING of net.connect above, not a variant: the payload's TLS
    // options (../secure-connect-params.ts) and the broker method (checked
    // against the separate https.connect grant and dialled via node:tls --
    // ../../capabilities/net-connect-secure.ts) differ. Everything past that call -- the
    // port pair, the byte-pump relay, the port delivery -- is
    // deliverTcpSocket, unchanged; the reply adds the handshake facts.
    case 'net.connectSecure': {
      const parsed = parseSecureConnectParams(payload)
      if (!parsed.ok) throw fail('invalid', `net.connectSecure: ${parsed.problem}`)
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const socket = await broker.net.connectSecure(origin, withSignal(parsed.params, dialAbandoned), way)
      await refuseIfAbandoned(socket, dialAbandoned)
      const descriptor = await deliverTcpSocket(origin, socket, event, transport)
      return { ...descriptor, tls: handshakeOf(socket) }
    }
    case 'net.udpBind': {
      if (!isNetUdpBindParams(payload)) throw fail('invalid', "net.udpBind requires { port: number, scope?: 'local' | 'network' }")
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const socket = await broker.net.udpBind(origin, { ...bindOptions(payload), ...(payload.reuseAddress === true ? { reuseAddress: true } : {}) }, way)

      const pair = transport.createPortPair()
      const relay = createDatagramRelay({
        origin,
        socket,
        port: pair.port1,
        registry: transport.registry,
        inboundWindow: LIMITS.inboundDatagramWindow,
        inboundWindowBytes: LIMITS.inboundDatagramWindowBytes,
        outboundWindow: LIMITS.outboundDatagramWindow
      })

      const abandon = async (reason: string): Promise<never> => {
        relay.stop('internal')
        try {
          await socket.close()
        } catch {
          // As net.connect's: the handle table already owns the release.
        }
        throw fail('internal', reason)
      }

      await (transport.deliver ?? deliverPort)({
        origin,
        handleId: socket.id,
        frame: event.senderFrame,
        port2: pair.port2,
        abandon
      })

      const descriptor: UdpSocketDescriptor = {
        id: socket.id,
        localAddress: socket.localAddress,
        localPort: socket.localPort
      }
      return descriptor
    }
    // A114/d-0028: the server's own port is delivered the same way a
    // net.connect socket's is (deliverTcpServer, ../relay/server.ts); each
    // connection it later accepts arrives over THAT port as an
    // AcceptedMessage, not through another control-channel round trip --
    // see ../relay/server.ts's own header for the shape this reuses.
    case 'net.listen': {
      if (!isNetUdpBindParams(payload)) throw fail('invalid', "net.listen requires { port: number, scope?: 'local' | 'network' }")
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const server = await broker.net.listen(origin, bindOptions(payload), way)
      return await deliverTcpServer(origin, server, event, transport)
    }
    // `net.listen` serving TLS (ADR-0120): the options are validated here, the credentials go to the broker once and
    // are kept nowhere on this path, and the server is delivered exactly as net.listen's is. Each connection the
    // server accepts later carries its handshake on its AcceptedMessage (../relay/server.ts).
    case 'net.listenSecure': {
      const parsed = parseSecureListenParams(payload)
      if (!parsed.ok) throw fail('invalid', `net.listenSecure: ${parsed.problem}`)
      if (transport === undefined) throw fail('internal', 'no port transport configured for this broker')
      const server = await broker.net.listenSecure(origin, parsed.params, way)
      return await deliverTcpServer(origin, server, event, transport)
    }
    // The page withdrawing one of its own pending dials. Only the frame that sent the dial, under the origin derived
    // for it, can find it (../pending-dials.ts); anything else is a silent no-op, as net.close is for a stranger's id.
    case 'net.cancel': {
      if (!isNetCancelParams(payload)) throw fail('invalid', 'net.cancel requires { requestId: string }')
      if (event.senderFrame !== null) transport?.dials.cancel(event.senderFrame, origin, payload.requestId)
      return undefined
    }
    case 'net.close': {
      if (!isNetCloseParams(payload)) throw fail('invalid', 'net.close requires { id: string }')
      // Idempotent, silent no-op for an id this origin was never handed --
      // matching TcpSocket.close()'s own contract (handle-contracts.md's
      // "Common shape" section) -- rather than distinguishing "wrong origin"
      // from "already gone", either of which would let an app probe for
      // handles it does not hold. Covers a server's own id too: RegisteredSocket's
      // `kind: 'server'` entry (../relay/port-transport.ts) answers `close` the same way.
      const entry = transport?.registry.get(origin, payload.id)
      if (entry !== undefined) await entry.close()
      return undefined
    }
    case 'net.setNoDelay': {
      if (!isNetSetNoDelayParams(payload)) throw fail('invalid', 'net.setNoDelay requires { id: string, on: boolean }')
      // Same T11c ownership check and same silent-no-op contract as
      // net.close above, over the same registry -- a handle id from one
      // origin means nothing presented by another.
      const entry = transport?.registry.get(origin, payload.id)
      // 'invalid', not the silent no-op an unknown id gets: the app HOLDS this
      // handle, so calling a TCP-only option on it is its own bug rather than
      // a probe for handles it does not have, and telling it so leaks nothing.
      if (entry?.kind === 'udp') throw fail('invalid', 'setNoDelay is not available on a UDP socket')
      if (entry?.kind === 'server') throw fail('invalid', 'setNoDelay is not available on a TCP server')
      if (entry !== undefined) await entry.setNoDelay(payload.on)
      return undefined
    }
    case 'net.setKeepAlive': {
      if (!isNetSetKeepAliveParams(payload)) throw fail('invalid', 'net.setKeepAlive requires { id: string, on: boolean }')
      const entry = transport?.registry.get(origin, payload.id)
      if (entry?.kind === 'udp') throw fail('invalid', 'setKeepAlive is not available on a UDP socket')
      if (entry?.kind === 'server') throw fail('invalid', 'setKeepAlive is not available on a TCP server')
      if (entry !== undefined) await entry.setKeepAlive(payload.on, payload.initialDelayMs)
      return undefined
    }
    // No port pair, no handle registration -- unlike every other case here,
    // `broker.net.lookup` (d-0030) resolves once and hands back plain data,
    // never a live resource (capabilities/net.ts's own `lookup` doc). The
    // CONTROL_CHANNEL round trip alone is the whole delivery.
    case 'net.lookup': {
      if (!isNetLookupParams(payload)) throw fail('invalid', 'net.lookup requires { hostname: string }')
      return await broker.net.lookup(origin, { hostname: payload.hostname }, way)
    }
    case 'net.resolve': {
      if (!isNetResolveParams(payload)) throw fail('invalid', 'net.resolve requires { hostname: string, type: string | number }')
      return await broker.net.resolve(origin, withSignal({ hostname: payload.hostname, type: payload.type }, dialAbandoned), way)
    }
    case 'net.localAddresses':
      return await broker.net.localAddresses(origin, way)
    case 'net.udpJoinGroup':
    case 'net.udpLeaveGroup':
    case 'net.udpMulticastInterface':
    case 'net.udpMulticastLoopback':
      return await dispatchMulticast(origin, method, payload, transport)
    default: {
      // Exhaustiveness check, same reasoning as ../ipc.ts's own dispatch():
      // if NetControlMethod ever gains a member no case above names, this
      // line fails to compile instead of silently resolving to `undefined`.
      const unrouted: never = method
      throw fail('internal', `unrouted net control method: ${unrouted as string}`)
    }
  }
}
