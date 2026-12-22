// The preload of a sealed integration host (src/main/integration-host/), and of nothing else. It runs in the host's main
// frame only, and stands `window.orivonIntegration` only when the document is exactly the entry the host was declared to
// run, so a host that was ever navigated elsewhere gets nothing. The main end of the channel is handed over as a port the
// page cannot reach: it stays in this isolated world behind the closures that are handed to the main-world installer (T17).
// A page host the browser launched with INTEGRATION_HOST_NET_ARGUMENT, because its own declaration reaches the network and holds that
// reach, is given `net` as well, and the routed fetch over it. A component's document, which runs no page script, holds the same sockets for its Worker only.
// One launched with INTEGRATION_HOST_TUNNEL_ARGUMENT, because it is a tunnel, is also given
// `provideTunnel`, and receives the port of each stream the browser asks it to open on a channel of its own. A component's
// document is never given `provideTunnel`. One launched with INTEGRATION_HOST_AGENT_ARGUMENT, because its row is an AI agent's, is given
// `agent.plan` and `agent.mode`; a component's document never is. One launched with INTEGRATION_HOST_NATIVE_ARGUMENT, because its declaration names programs, is given `native`. Every page host is given `secrets`, answered by the browser for the integration it runs for, and a host of a test build `testValue`, which holds the value given for the package named by INTEGRATION_HOST_PACKAGE_ARGUMENT and no other.
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_HOST_AGENT_ARGUMENT, INTEGRATION_HOST_EGRESS_CHANNEL, INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_NATIVE_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_PACKAGE_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_PROVIDES_ARGUMENT, INTEGRATION_HOST_READY_CHANNEL, INTEGRATION_HOST_TUNNEL_ARGUMENT, INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT, INTEGRATION_HOST_TUNNEL_PORT_CHANNEL } from '../main/channels.js'
import { LIMITS } from '../contracts/index.js'
import { parseComponentLaunch } from '../main/integration-host/component-launch.js'
import { exposeHostRoutedNetwork } from './expose-fetch-route.js'
import { inMainFrame } from './frame.js'
import { createHostNetBridge } from './integration-host-net.js'
import { createHostSecretsBridge } from './integration-host-secrets.js'
import { installHostSecrets } from './integration-host-secrets-world.js'
import { installHostTestValue, testValuesOf } from './integration-host-test-value.js'
import { createHostTunnel } from './integration-host-tunnel.js'
import { installHostNet } from './integration-host-net-world.js'
import { createHostNativeBridge } from './integration-host-native.js'
import { installHostNative } from './integration-host-native-world.js'
import { installProvidedCallSeam, provideComponent } from './integration-host-component.js'
import { declaredEntry, declaredProvides, isDeclaredEntry } from './integration-host-launch.js'
import { createHostRuntime } from './integration-host-surface.js'
import { createSocketBridge } from './ports/socket-bridge.js'
import type { IpcRendererLike } from './ports/socket-bridge.js'
import { wrapPort } from './ports/socket.js'
import { installHostApi } from './integration-host-world.js'
import { installCodeStreamBuilder } from './surface/main-world-code-stream.js'
import { installStreamBuilders } from './surface/main-world-streams.js'

if (inMainFrame() && isDeclaredEntry(location.href, declaredEntry(process.argv, INTEGRATION_HOST_ENTRY_ARGUMENT))) {
  const launch = parseComponentLaunch(process.argv)
  const tunnelPorts = launch === undefined && process.argv.includes(INTEGRATION_HOST_TUNNEL_ARGUMENT) && process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
    ? createSocketBridge({ ipcRenderer: ipcRenderer as unknown as IpcRendererLike, portChannel: INTEGRATION_HOST_TUNNEL_PORT_CHANNEL, wrapPort })
    : undefined
  // A page may provide what the browser names for it; a component's document provides exactly the codes and functions it was launched with.
  const runtime = createHostRuntime(launch === undefined ? declaredProvides(process.argv, INTEGRATION_HOST_PROVIDES_ARGUMENT) : launch.codes, tunnelPorts === undefined ? undefined : (post) => createHostTunnel({ post, waitForPort: tunnelPorts.waitForPort, datagrams: process.argv.includes(INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT) }), launch === undefined && process.argv.includes(INTEGRATION_HOST_AGENT_ARGUMENT))
  if (launch !== undefined) {
    // Only a component of a type that reaches the network, in a host started with that reach, can be given sockets; each start of its
    // Worker asks the browser again whether the integration holds them now.
    const network = launch.egress && process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
      ? { bridge: createHostNetBridge(), holds: async () => await ipcRenderer.invoke(INTEGRATION_HOST_EGRESS_CHANNEL) === true }
      : undefined
    installProvidedCallSeam(provideComponent(runtime, launch, undefined, network))
  }
  ipcRenderer.on(INTEGRATION_HOST_PORT_CHANNEL, (event) => {
    const port = event.ports[0]
    if (port !== undefined) runtime.accept(port as unknown as Parameters<typeof runtime.accept>[0])
  })
  try {
    // A component's document is the browser's own and runs no page script, so it is handed no surface and no network.
    if (launch === undefined) {
      const net = process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
      if (net) {
        contextBridge.executeInMainWorld({ func: installStreamBuilders, args: [] })
        contextBridge.executeInMainWorld({
          func: installHostNet,
          args: [createHostNetBridge(runtime.tunnel), { readWindowBytes: LIMITS.readWindowBytes, writeWindowBytes: LIMITS.writeWindowBytes, inboundDatagramWindow: LIMITS.inboundDatagramWindow, outboundDatagramWindow: LIMITS.outboundDatagramWindow }]
        })
      }
      // Immediately before installHostApi, in the same synchronous turn: it takes the builder, and `secrets`, off the window.
      contextBridge.executeInMainWorld({ func: installHostSecrets, args: [createHostSecretsBridge()] })
      if (process.argv.includes(INTEGRATION_HOST_NATIVE_ARGUMENT)) contextBridge.executeInMainWorld({ func: installHostNative, args: [createHostNativeBridge()] })
      const testValues = testValuesOf(process.env, declaredEntry(process.argv, INTEGRATION_HOST_PACKAGE_ARGUMENT))
      if (testValues !== undefined) contextBridge.executeInMainWorld({ func: installHostTestValue, args: [testValues] })
      contextBridge.executeInMainWorld({ func: installCodeStreamBuilder, args: [] })
      contextBridge.executeInMainWorld({ func: installHostApi, args: [runtime.bridge] })
      if (net) exposeHostRoutedNetwork()
    }
    // A host with no way to stand the surface is not reported ready, so it never opens and is never given a channel.
    ipcRenderer.send(INTEGRATION_HOST_READY_CHANNEL)
  } catch (error) {
    console.error('[orivon] the integration surface was not installed', error)
  }
}
