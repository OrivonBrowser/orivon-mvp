// net.connect / net.connectSecure / net.udpBind / net.listen / net.listenSecure / net.lookup's
// page-facing bridge closures, split out of ./orivon.ts under
// code-guidelines.md Rule 2 -- the net.* surface a `net.listen`/`net.lookup`
// lane would otherwise have grown alongside every other capability's code.
// See ./README.md's Design notes for the rest of this split.

import { ipcRenderer } from 'electron'
import { PORT_CHANNEL } from '../../main/channels.js'
import { call, TIMEOUT_MS } from './control-call.js'
import type { OnAbandon } from './control-call.js'
import { createSocketBridge } from '../ports/socket-bridge.js'
import type { IpcRendererLike } from '../ports/socket-bridge.js'
import { createSocketPort, wrapPort } from '../ports/socket.js'
import { createDatagramPort } from '../ports/datagram.js'
import type { PortLike } from '../ports/socket.js'
import { createServerPort } from '../ports/server.js'
import type { AcceptedConnection } from '../ports/server.js'
import type { MainWorldServerBridge, MainWorldSocketBridge, MainWorldUdpBridge } from './main-world-bridges.js'
import type { AcceptedHandshake, BindScope, DnsRecord, DnsRecordType, GroupOptions, IpFamily, LookupAddress, SecureConnectOptions, SecureHandshake, SecureListenOptions } from '../../contracts/index.js'

/**
 * What `net.connect`'s CONTROL_CHANNEL reply actually carries -- deliberately
 * NOT imported from ../../broker/transport/relay/port-transport.ts's SocketDescriptor: this
 * directory's own README forbids importing src/broker/ at all (a preload
 * runs in the renderer process; broker logic cannot run there), so the
 * shape is repeated at this trust boundary rather than shared across it.
 */
interface SocketDescriptor {
  readonly id: string
  readonly remoteAddress: string
  readonly remotePort: number
  readonly localAddress: string
  readonly localPort: number
  /** net.connectSecure's reply, or a `net.listenSecure` connection's handshake. */
  readonly tls?: SecureHandshake | AcceptedHandshake
}

/** `net.udpBind`'s reply. Repeated at this trust boundary for the same reason SocketDescriptor is. */
interface UdpSocketDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

/** `net.listen`'s reply. Repeated at this trust boundary for the same reason SocketDescriptor is. */
interface TcpServerDescriptor {
  readonly id: string
  readonly localAddress: string
  readonly localPort: number
}

const socketBridge = createSocketBridge({ ipcRenderer: ipcRenderer as unknown as IpcRendererLike, portChannel: PORT_CHANNEL, wrapPort })

/**
 * The one net.connect closure handed into the main world. Correlates the
 * CONTROL_CHANNEL descriptor with its separately-delivered PORT_CHANNEL
 * port (socketBridge.waitForPort handles either arrival order), then wraps
 * that port in a SocketPort (../ports/socket.ts) -- the whole per-socket state
 * machine main-world-sockets.ts needs, plus the three control-channel
 * operations (close/setNoDelay/setKeepAlive) net.connect itself doesn't
 * expose.
 */
export async function netConnectBridge (opts: { host: string, port: number }, onAbandon?: OnAbandon): Promise<MainWorldSocketBridge> {
  const descriptor = await call<SocketDescriptor>('net.connect', opts, TIMEOUT_MS.net, onAbandon)
  try {
    return buildBridgeResult(descriptor, await socketBridge.waitForPort(descriptor.id))
  } catch (error) {
    // The broker already registered this socket against the concurrentSockets
    // cap the instant net.connect replied -- if anything after that fails
    // (most plausibly waitForPort's own 35s timeout racing a slow-but-real
    // dial), nothing else on this side ever tells it to release the slot.
    // Best-effort and fire-and-forget: this cleanup's own failure must not
    // shadow the real error the caller is about to see.
    call('net.close', { id: descriptor.id }, TIMEOUT_MS.net).catch(() => {})
    throw error
  }
}

/**
 * net.connectSecure's own bridge closure -- a SIBLING of netConnectBridge
 * above, not a second implementation: the CONTROL_CHANNEL method name is
 * the only difference, and `opts` carries the TLS options through as the
 * page gave them. `net.connectSecure` resolves to net.connect's
 * SocketDescriptor plus `tls` (../../broker/transport/dispatch/net.ts's
 * deliverTcpSocket is shared by both on the broker side), so
 * buildBridgeResult below is reused rather than copied (code-guidelines.md
 * Rule 3).
 */
export async function netConnectSecureBridge (opts: Omit<SecureConnectOptions, 'signal'>, onAbandon?: OnAbandon): Promise<MainWorldSocketBridge> {
  const descriptor = await call<SocketDescriptor>('net.connectSecure', opts, TIMEOUT_MS.net, onAbandon)
  try {
    return buildBridgeResult(descriptor, await socketBridge.waitForPort(descriptor.id))
  } catch (error) {
    // Same reasoning as netConnectBridge's own catch: release the slot the
    // broker already counted this socket against.
    call('net.close', { id: descriptor.id }, TIMEOUT_MS.net).catch(() => {})
    throw error
  }
}

function buildBridgeResult (descriptor: SocketDescriptor, port: PortLike): MainWorldSocketBridge {
  const socketPort = createSocketPort({ handleId: descriptor.id, port })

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
      await call('net.close', { id: descriptor.id }, TIMEOUT_MS.net)
      socketPort.dispose()
    },
    setNoDelay: async (on) => { await call('net.setNoDelay', { id: descriptor.id, on }, TIMEOUT_MS.net) },
    setKeepAlive: async (on, initialDelayMs) => {
      // exactOptionalPropertyTypes: an explicit `initialDelayMs: undefined`
      // is not the same as omitting the key.
      const payload = initialDelayMs === undefined
        ? { id: descriptor.id, on }
        : { id: descriptor.id, on, initialDelayMs }
      await call('net.setKeepAlive', payload, TIMEOUT_MS.net)
    }
  }
}

/**
 * What `net.udpBind` and `net.listen` send: the app's argument, without a
 * `scope`, `family` or `address` key it left undefined, so the broker's own default applies to an
 * omitted one. Whatever else the app passed, including something that is not
 * an object at all, is forwarded as it is: the broker refuses a bad argument
 * or a scope that is neither 'local' nor 'network' as 'invalid'.
 */
function bindPayload (opts: unknown): unknown {
  if (typeof opts !== 'object' || opts === null) return opts
  return Object.fromEntries(Object.entries(opts).filter(([key, value]) => (key !== 'scope' && key !== 'family' && key !== 'address') || value !== undefined))
}

/**
 * `net.udpBind`'s counterpart to netConnectBridge, and it correlates the same
 * two channels the same way -- ../ports/socket-bridge.ts is kind-agnostic, so the
 * caller is what knows which kind of port it asked for.
 */
export async function netUdpBindBridge (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: true }): Promise<MainWorldUdpBridge> {
  const descriptor = await call<UdpSocketDescriptor>('net.udpBind', bindPayload(opts), TIMEOUT_MS.net)
  try {
    return buildUdpBridgeResult(descriptor, await socketBridge.waitForPort(descriptor.id))
  } catch (error) {
    // Same reasoning as netConnectBridge's: the broker counted this socket
    // against concurrentSockets the instant it replied, and nothing else on
    // this side would ever release the slot.
    call('net.close', { id: descriptor.id }, TIMEOUT_MS.net).catch(() => {})
    throw error
  }
}

function buildUdpBridgeResult (descriptor: UdpSocketDescriptor, port: PortLike): MainWorldUdpBridge {
  const datagramPort = createDatagramPort({ handleId: descriptor.id, port })

  const group = async (method: 'net.udpJoinGroup' | 'net.udpLeaveGroup', address: string, options: GroupOptions | undefined): Promise<void> => {
    await call(method, { id: descriptor.id, group: address, address: options?.address, source: options?.source }, TIMEOUT_MS.net)
  }

  return {
    id: descriptor.id,
    localAddress: descriptor.localAddress,
    localPort: descriptor.localPort,
    joinGroup: async (address, options) => { await group('net.udpJoinGroup', address, options) },
    leaveGroup: async (address, options) => { await group('net.udpLeaveGroup', address, options) },
    setMulticastInterface: async (address) => { await call('net.udpMulticastInterface', { id: descriptor.id, address }, TIMEOUT_MS.net) },
    setMulticastLoopback: async (on) => { await call('net.udpMulticastLoopback', { id: descriptor.id, on }, TIMEOUT_MS.net) },
    onDatagram: datagramPort.onDatagram,
    onReadEnd: datagramPort.onReadEnd,
    onDropped: datagramPort.onDropped,
    onRefusal: datagramPort.onRefusal,
    onFatal: datagramPort.onFatal,
    reportConsumed: datagramPort.reportConsumed,
    send: datagramPort.send,
    closed: datagramPort.closed,
    close: async () => {
      await call('net.close', { id: descriptor.id }, TIMEOUT_MS.net)
      datagramPort.dispose()
    }
  }
}

/**
 * `net.listen`'s own bridge closure -- A114/d-0028's page-reachable half.
 * Correlates the two channels exactly as netUdpBindBridge does; unlike
 * that one, the "port" it correlates is not the socket's own bytes but the
 * SERVER's own accept-demand/AcceptedMessage channel (../ports/server.ts).
 */
export async function netListenBridge (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }): Promise<MainWorldServerBridge> {
  const descriptor = await call<TcpServerDescriptor>('net.listen', bindPayload(opts), TIMEOUT_MS.net)
  try {
    return buildServerBridgeResult(descriptor, await socketBridge.waitForPort(descriptor.id))
  } catch (error) {
    // Same reasoning as netConnectBridge's/netUdpBindBridge's own catch: the
    // broker counted this server against concurrentSockets the instant it
    // replied, and nothing else on this side would ever release the slot.
    call('net.close', { id: descriptor.id }, TIMEOUT_MS.net).catch(() => {})
    throw error
  }
}

/**
 * `net.listenSecure`'s own bridge closure -- a SIBLING of netListenBridge, as netConnectSecureBridge is of
 * netConnectBridge: the method name and the options differ, and everything after the reply is the same. The options
 * carry the app's key material, so they go to the broker in this one call and are kept nowhere on this side.
 */
export async function netListenSecureBridge (opts: SecureListenOptions): Promise<MainWorldServerBridge> {
  const descriptor = await call<TcpServerDescriptor>('net.listenSecure', bindPayload(opts), TIMEOUT_MS.net)
  try {
    return buildServerBridgeResult(descriptor, await socketBridge.waitForPort(descriptor.id))
  } catch (error) {
    // Same reasoning as netListenBridge's own catch: release the slot the broker already counted.
    call('net.close', { id: descriptor.id }, TIMEOUT_MS.net).catch(() => {})
    throw error
  }
}

/**
 * Builds ONE accepted connection's own bridge -- reusing buildBridgeResult
 * unchanged (code-guidelines.md Rule 3): an accepted socket and a dialled
 * one are the same thing once accepted, so this just reshapes
 * AcceptedConnection's fields into the SocketDescriptor shape
 * buildBridgeResult already expects. `connection.port` is already a
 * ../ports/socket.ts PortLike -- ../ports/server.ts wrapped the raw transferred
 * MessagePort the instant its AcceptedMessage arrived.
 */
function buildAcceptedBridge (connection: AcceptedConnection): MainWorldSocketBridge {
  return buildBridgeResult(
    {
      id: connection.socketId,
      remoteAddress: connection.remoteAddress,
      remotePort: connection.remotePort,
      localAddress: connection.localAddress,
      localPort: connection.localPort,
      // A TLS listener's connection: what its handshake established rides with it.
      ...(connection.handshake === undefined ? {} : { tls: connection.handshake })
    },
    connection.port
  )
}

function buildServerBridgeResult (descriptor: TcpServerDescriptor, port: PortLike): MainWorldServerBridge {
  const serverPort = createServerPort({ handleId: descriptor.id, port })

  return {
    id: descriptor.id,
    localAddress: descriptor.localAddress,
    localPort: descriptor.localPort,
    onConnection: (cb) => { serverPort.onAccepted((connection) => { cb(buildAcceptedBridge(connection)) }) },
    onReadEnd: serverPort.onReadEnd,
    reportAccepted: serverPort.reportAccepted,
    closed: serverPort.closed,
    close: async () => {
      await call('net.close', { id: descriptor.id }, TIMEOUT_MS.net)
      serverPort.dispose()
    }
  }
}

/**
 * `net.lookup` (d-0030). UNLIKE every other closure in this file, this is a
 * PLAIN request/response -- no PORT_CHANNEL correlation, no bridge object,
 * because the broker hands back data, not a live handle (../broker/net-
 * capability.ts's own `lookup` doc explains why there is nothing to
 * acquire). One `call()`, the same as `surface/orivon.ts`'s own
 * `fs.readFile`.
 */
export async function netLookupBridge (opts: { hostname: string }): Promise<readonly LookupAddress[]> {
  return await call('net.lookup', opts, TIMEOUT_MS.net)
}

/** `net.resolve`: plain data too, with `connect`'s way of abandoning the call. */
export async function netResolveBridge (opts: { hostname: string, type: DnsRecordType }, onAbandon?: OnAbandon): Promise<readonly DnsRecord[]> {
  return await call('net.resolve', opts, TIMEOUT_MS.net, onAbandon)
}

/** `net.localAddresses`: plain data, as `net.lookup`. */
export async function netLocalAddressesBridge (): Promise<readonly LookupAddress[]> {
  return await call('net.localAddresses', {}, TIMEOUT_MS.net)
}
