// What a socket's `net.connect` reply and its delivered port become in the isolated world: the closures `main-world-sockets.ts`'s
// `buildSocket` turns into a TcpSocket. Shared by a page's `orivon.net` (./net.ts) and a sealed integration host's
// `orivonIntegration.net` (../integration-host-net.ts), which differ only in the channel the three control operations travel on.
import { browserAnswers } from './control-call.js'
import { createSocketPort } from '../ports/socket.js'
import type { PortLike } from '../ports/socket.js'
import type { MainWorldSocketBridge } from './main-world-bridges.js'
import type { AcceptedHandshake, SecureHandshake } from '../../contracts/index.js'

/**
 * What `net.connect`'s reply actually carries -- deliberately NOT imported from
 * ../../broker/transport/relay/port-transport.ts's SocketDescriptor: this directory's own README forbids importing src/broker/ at
 * all (a preload runs in the renderer process; broker logic cannot run there), so the shape is repeated at this trust boundary
 * rather than shared across it.
 */
export interface SocketDescriptor {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  /** net.connectSecure's reply, or a `net.listenSecure` connection's handshake. */
  readonly tls?: SecureHandshake | AcceptedHandshake
}

/** The operations on a socket the broker holds: one request to the channel the socket's page speaks on. The `net.udp*` ones are a datagram socket's (./bind-bridge-result.ts). */
export type SocketControl = (
  method: 'net.close' | 'net.setNoDelay' | 'net.setKeepAlive' | 'net.udpJoinGroup' | 'net.udpLeaveGroup' | 'net.udpMulticastInterface' | 'net.udpMulticastLoopback',
  payload: unknown
) => Promise<unknown>

/** `descriptor`'s socket over its delivered `port`, with `control` carrying close, setNoDelay and setKeepAlive. */
export function buildSocketBridge (descriptor: SocketDescriptor, port: PortLike, control: SocketControl): MainWorldSocketBridge {
  const socketPort = createSocketPort({ handleId: descriptor.id, port, browserAnswers })

  return {
    id: descriptor.id,
    remoteAddress: descriptor.remoteAddress,
    remotePort: descriptor.remotePort,
    localAddress: descriptor.localAddress,
    localPort: descriptor.localPort,
    ...(descriptor.tls === undefined ? {} : { tls: descriptor.tls }),
    onData: socketPort.onData,
    onReadEnd: socketPort.onReadEnd,
    reportConsumed: socketPort.reportConsumed,
    write: socketPort.write,
    endWrite: socketPort.endWrite,
    abortWrite: socketPort.abortWrite,
    onFatal: socketPort.onFatal,
    closed: socketPort.closed,
    close: async () => {
      await control('net.close', { id: descriptor.id })
      socketPort.dispose()
    },
    setNoDelay: async (on) => { await control('net.setNoDelay', { id: descriptor.id, on }) },
    setKeepAlive: async (on, initialDelayMs) => {
      // exactOptionalPropertyTypes: an explicit `initialDelayMs: undefined`
      // is not the same as omitting the key.
      const payload = initialDelayMs === undefined
        ? { id: descriptor.id, on }
        : { id: descriptor.id, on, initialDelayMs }
      await control('net.setKeepAlive', payload)
    }
  }
}
