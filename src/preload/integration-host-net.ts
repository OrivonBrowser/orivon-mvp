// The isolated-world half of `orivonIntegration.net` in the host of an integration that reaches the network. Made only for a
// host the browser launched with INTEGRATION_HOST_NET_ARGUMENT, so any other host has no way to ask for a socket. It speaks the
// control envelope of a page's `orivon.net` on the host's own channel, and receives each socket's port (a connection's, a listener's
// and a datagram socket's alike) on the host's own port channel, so a socket of a host and a socket of a page can never be mistaken
// for each other. The main world gets closures only (integration-host-net-world.ts); the ports stay here. What the browser answers a
// listen or a datagram bind with is the broker's own, by the grants the integration holds: a refusal reaches the integration as a
// site's does.
import { ipcRenderer } from 'electron'
import { INTEGRATION_HOST_NET_CHANNEL, INTEGRATION_HOST_NET_PORT_CHANNEL } from '../main/channels.js'
import type { BindScope, IpFamily, LookupAddress, RouterMapping, SecureConnectOptions, SecureListenOptions } from '../contracts/index.js'
import { createSocketBridge } from './ports/socket-bridge.js'
import type { IpcRendererLike } from './ports/socket-bridge.js'
import { wrapPort } from './ports/socket.js'
import type { HostTunnelBridge } from './integration-host-tunnel.js'
import { callOn, TIMEOUT_MS } from './surface/control-call.js'
import type { OnAbandon } from './surface/control-call.js'
import { bindPayload, buildServerBridge, buildUdpBridge } from './surface/bind-bridge-result.js'
import type { MainWorldServerBridge, MainWorldSocketBridge, MainWorldUdpBridge } from './surface/main-world-bridges.js'
import { buildSocketBridge } from './surface/socket-bridge-result.js'
import type { SocketControl, SocketDescriptor } from './surface/socket-bridge-result.js'

/** The closures the main-world installer is handed. Each rejects with a plain object carrying the code, which survives the bridge. */
export interface HostNetBridge {
  readonly netConnect: (opts: { host: string, port: number, localPort?: number }, onAbandon?: OnAbandon) => Promise<MainWorldSocketBridge>
  readonly netConnectSecure: (opts: Omit<SecureConnectOptions, 'signal'>, onAbandon?: OnAbandon) => Promise<MainWorldSocketBridge>
  readonly netLookup: (opts: { hostname: string }) => Promise<readonly LookupAddress[]>
  readonly netListen: (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string }) => Promise<MainWorldServerBridge>
  readonly netListenSecure: (opts: SecureListenOptions) => Promise<MainWorldServerBridge>
  readonly netUdpBind: (opts: { port: number, scope?: BindScope, family?: IpFamily, address?: string, reuseAddress?: true }) => Promise<MainWorldUdpBridge>
  /** `orivonIntegration.router`: the router is asked for one port, and told to let it go. */
  readonly routerOpen: (port: number) => Promise<RouterMapping>
  readonly routerClose: (port: number) => Promise<void>
  /** Where `provideTunnel` ends; present only in the host of a tunnel integration. */
  readonly tunnel?: HostTunnelBridge
}

export function createHostNetBridge (tunnel?: HostTunnelBridge): HostNetBridge {
  const ports = createSocketBridge({ ipcRenderer: ipcRenderer as unknown as IpcRendererLike, portChannel: INTEGRATION_HOST_NET_PORT_CHANNEL, wrapPort })
  const control: SocketControl = async (method, payload) => await callOn(INTEGRATION_HOST_NET_CHANNEL, method, payload, TIMEOUT_MS.net)

  async function dial (method: 'net.connect' | 'net.connectSecure', opts: unknown, onAbandon: OnAbandon | undefined): Promise<MainWorldSocketBridge> {
    const descriptor = await callOn<SocketDescriptor>(INTEGRATION_HOST_NET_CHANNEL, method, opts, TIMEOUT_MS.net, onAbandon)
    try {
      return buildSocketBridge(descriptor, await ports.waitForPort(descriptor.id), control)
    } catch (error) {
      // The broker counted this socket against the integration's allowance when it replied; nothing else would release the slot.
      control('net.close', { id: descriptor.id }).catch(() => {})
      throw error
    }
  }

  /** A listener or a datagram socket: the reply names it, its port arrives on the host's port channel, and `build` makes the bridge over both. */
  async function bind<T> (method: 'net.listen' | 'net.listenSecure' | 'net.udpBind', opts: unknown, build: (descriptor: { readonly id: string, readonly localAddress: string, readonly localPort: number }, port: Awaited<ReturnType<typeof ports.waitForPort>>) => T): Promise<T> {
    const descriptor = await callOn<{ readonly id: string, readonly localAddress: string, readonly localPort: number }>(INTEGRATION_HOST_NET_CHANNEL, method, bindPayload(opts), TIMEOUT_MS.net)
    try {
      return build(descriptor, await ports.waitForPort(descriptor.id))
    } catch (error) {
      // As a dialled socket: the broker counted this one against the integration's allowance when it replied.
      control('net.close', { id: descriptor.id }).catch(() => {})
      throw error
    }
  }

  return {
    netConnect: async (opts, onAbandon) => await dial('net.connect', opts, onAbandon),
    netConnectSecure: async (opts, onAbandon) => await dial('net.connectSecure', opts, onAbandon),
    netLookup: async (opts) => await callOn<readonly LookupAddress[]>(INTEGRATION_HOST_NET_CHANNEL, 'net.lookup', opts, TIMEOUT_MS.net),
    netListen: async (opts) => await bind('net.listen', opts, (descriptor, port) => buildServerBridge(descriptor, port, control)),
    netListenSecure: async (opts) => await bind('net.listenSecure', opts, (descriptor, port) => buildServerBridge(descriptor, port, control)),
    netUdpBind: async (opts) => await bind('net.udpBind', opts, (descriptor, port) => buildUdpBridge(descriptor, port, control)),
    routerOpen: async (port) => await callOn<RouterMapping>(INTEGRATION_HOST_NET_CHANNEL, 'router.open', { port }, TIMEOUT_MS.net),
    routerClose: async (port) => { await callOn<null>(INTEGRATION_HOST_NET_CHANNEL, 'router.close', { port }, TIMEOUT_MS.net) },
    ...(tunnel === undefined ? {} : { tunnel })
  }
}
