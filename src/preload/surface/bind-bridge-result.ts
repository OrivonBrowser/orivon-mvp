// What a listener's and a datagram socket's replies and delivered ports become in the isolated world: the closures `main-world-sockets.ts`'s
// `buildServer` and `buildUdpSocket` turn into a TcpServer and a UdpSocket. Shared by a page's `orivon.net` (./net.ts) and a sealed
// integration host's `orivonIntegration.net` (../integration-host-net.ts), which differ only in the channel `net.close` and the bind
// requests travel on, as ./socket-bridge-result.ts is shared for a connected socket.
import type { GroupOptions } from '../../contracts/index.js'
import { browserAnswers } from './control-call.js'
import { createDatagramPort } from '../ports/datagram.js'
import { createServerPort } from '../ports/server.js'
import type { AcceptedConnection } from '../ports/server.js'
import type { PortLike } from '../ports/socket.js'
import type { MainWorldServerBridge, MainWorldUdpBridge } from './main-world-bridges.js'
import { buildSocketBridge } from './socket-bridge-result.js'
import type { SocketControl } from './socket-bridge-result.js'

/** `net.udpBind`'s reply. Repeated at this trust boundary for the same reason `SocketDescriptor` is. */
export interface UdpSocketDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

/** `net.listen`'s reply. Repeated at this trust boundary for the same reason `SocketDescriptor` is. */
export interface TcpServerDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

/**
 * What `net.udpBind` and `net.listen` send: the app's argument, without a `scope`, `family` or `address` key it left undefined, so the broker's own
 * default applies to an omitted one. Whatever else the app passed, including something that is not an object at all, is forwarded as it is: the
 * broker refuses a bad argument or a scope that is neither 'local' nor 'network' as 'invalid'.
 */
export function bindPayload (opts: unknown): unknown {
  if (typeof opts !== 'object' || opts === null) return opts
  return Object.fromEntries(Object.entries(opts).filter(([key, value]) => (key !== 'scope' && key !== 'family' && key !== 'address') || value !== undefined))
}

/** `descriptor`'s datagram socket over its delivered `port`, with `control` carrying its close and its multicast calls. */
export function buildUdpBridge (descriptor: UdpSocketDescriptor, port: PortLike, control: SocketControl): MainWorldUdpBridge {
  const datagramPort = createDatagramPort({ handleId: descriptor.id, port, browserAnswers })
  const group = async (method: 'net.udpJoinGroup' | 'net.udpLeaveGroup', address: string, options: GroupOptions | undefined): Promise<void> => {
    await control(method, { id: descriptor.id, group: address, address: options?.address, source: options?.source })
  }

  return {
    id: descriptor.id,
    localAddress: descriptor.localAddress,
    localPort: descriptor.localPort,
    joinGroup: async (address, options) => { await group('net.udpJoinGroup', address, options) },
    leaveGroup: async (address, options) => { await group('net.udpLeaveGroup', address, options) },
    setMulticastInterface: async (address) => { await control('net.udpMulticastInterface', { id: descriptor.id, address }) },
    setMulticastLoopback: async (on) => { await control('net.udpMulticastLoopback', { id: descriptor.id, on }) },
    onDatagram: datagramPort.onDatagram,
    onDatagrams: datagramPort.onDatagrams,
    onReadEnd: datagramPort.onReadEnd,
    onDropped: datagramPort.onDropped,
    onRefusal: datagramPort.onRefusal,
    onFatal: datagramPort.onFatal,
    reportConsumed: datagramPort.reportConsumed,
    send: datagramPort.send,
    sendMany: datagramPort.sendMany,
    onSettled: datagramPort.onSettled,
    closed: datagramPort.closed,
    close: async () => {
      await control('net.close', { id: descriptor.id })
      datagramPort.dispose()
    }
  }
}

/**
 * One accepted connection's own bridge, reusing `buildSocketBridge` unchanged: an accepted socket and a dialled one are the same thing
 * once accepted, so this reshapes `AcceptedConnection`'s fields into the `SocketDescriptor` shape. `connection.port` is already a
 * `PortLike`: ../ports/server.ts wrapped the raw transferred port the instant its message arrived.
 */
function buildAcceptedBridge (connection: AcceptedConnection, control: SocketControl): ReturnType<typeof buildSocketBridge> {
  return buildSocketBridge(
    {
      id: connection.socketId,
      remoteAddress: connection.remoteAddress,
      remotePort: connection.remotePort,
      localAddress: connection.localAddress,
      localPort: connection.localPort,
      // A TLS listener's connection: what its handshake established rides with it.
      ...(connection.handshake === undefined ? {} : { tls: connection.handshake })
    },
    connection.port,
    control
  )
}

/** `descriptor`'s listener over its delivered `port`, which is the server's own accept-demand and accepted-connection channel (../ports/server.ts). */
export function buildServerBridge (descriptor: TcpServerDescriptor, port: PortLike, control: SocketControl): MainWorldServerBridge {
  const serverPort = createServerPort({ handleId: descriptor.id, port })

  return {
    id: descriptor.id,
    localAddress: descriptor.localAddress,
    localPort: descriptor.localPort,
    onConnection: (cb) => { serverPort.onAccepted((connection) => { cb(buildAcceptedBridge(connection, control)) }) },
    onReadEnd: serverPort.onReadEnd,
    reportAccepted: serverPort.reportAccepted,
    closed: serverPort.closed,
    close: async () => {
      await control('net.close', { id: descriptor.id })
      serverPort.dispose()
    }
  }
}
