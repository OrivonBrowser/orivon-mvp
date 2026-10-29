// The isolated-world half of `orivonIntegration.net` in the host of an integration whose type reaches the network. Made only for a
// host the browser launched with INTEGRATION_HOST_NET_ARGUMENT, so any other host has no way to ask for a socket. It speaks the
// control envelope of a page's `orivon.net` on the host's own channel, and receives each socket's port on the host's own port
// channel, so a socket of a host and a socket of a page can never be mistaken for each other. The main world gets closures only
// (integration-host-net-world.ts); the ports stay here.
import { ipcRenderer } from 'electron'
import { INTEGRATION_HOST_NET_CHANNEL, INTEGRATION_HOST_NET_PORT_CHANNEL } from '../main/channels.js'
import type { LookupAddress, SecureConnectOptions } from '../contracts/index.js'
import { createSocketBridge } from './ports/socket-bridge.js'
import type { IpcRendererLike } from './ports/socket-bridge.js'
import { wrapPort } from './ports/socket.js'
import type { HostTunnelBridge } from './integration-host-tunnel.js'
import { callOn, TIMEOUT_MS } from './surface/control-call.js'
import type { OnAbandon } from './surface/control-call.js'
import type { MainWorldSocketBridge } from './surface/main-world-bridges.js'
import { buildSocketBridge } from './surface/socket-bridge-result.js'
import type { SocketControl, SocketDescriptor } from './surface/socket-bridge-result.js'

/** The closures the main-world installer is handed. Each rejects with a plain object carrying the code, which survives the bridge. */
export interface HostNetBridge {
  readonly netConnect: (opts: { host: string, port: number }, onAbandon?: OnAbandon) => Promise<MainWorldSocketBridge>
  readonly netConnectSecure: (opts: Omit<SecureConnectOptions, 'signal'>, onAbandon?: OnAbandon) => Promise<MainWorldSocketBridge>
  readonly netLookup: (opts: { hostname: string }) => Promise<readonly LookupAddress[]>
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

  return {
    netConnect: async (opts, onAbandon) => await dial('net.connect', opts, onAbandon),
    netConnectSecure: async (opts, onAbandon) => await dial('net.connectSecure', opts, onAbandon),
    netLookup: async (opts) => await callOn<readonly LookupAddress[]>(INTEGRATION_HOST_NET_CHANNEL, 'net.lookup', opts, TIMEOUT_MS.net),
    ...(tunnel === undefined ? {} : { tunnel })
  }
}
