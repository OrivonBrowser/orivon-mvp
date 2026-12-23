// The preload of a sealed integration host's page (src/main/integration-host/), and of nothing else: a component's document is given
// `integration-component-host.ts`, and nothing this file reaches may carry the component Worker's runtime. It runs in the host's main
// frame only, and stands `window.orivonIntegration` only when the document is exactly the entry the host was declared to
// run, so a host that was ever navigated elsewhere gets nothing. The main end of the channel is handed over as a port the
// page cannot reach: it stays in this isolated world behind the closures that are handed to the main-world installer (T17).
// A page host the browser launched with INTEGRATION_HOST_NET_ARGUMENT, because its own declaration reaches the network and holds that
// reach, is given `net` as well, and the routed fetch over it.
// One launched with INTEGRATION_HOST_TUNNEL_ARGUMENT, because it is a tunnel, is also given
// `provideTunnel`, and receives the port of each stream the browser asks it to open on a channel of its own. One launched with INTEGRATION_HOST_AGENT_ARGUMENT, because its row is an AI agent's, is given
// `agent.plan` and `agent.mode`. One launched with INTEGRATION_HOST_NATIVE_ARGUMENT, because its declaration names programs, is given `native`. Every page host is given `secrets`, answered by the browser for the integration it runs for, and a host of a test build `testValue`, which holds the value given for the package named by INTEGRATION_HOST_PACKAGE_ARGUMENT and no other.
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_HOST_AGENT_ARGUMENT, INTEGRATION_HOST_COMPONENT_ARGUMENT, INTEGRATION_HOST_NATIVE_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_PACKAGE_ARGUMENT, INTEGRATION_HOST_PROVIDES_ARGUMENT, INTEGRATION_HOST_TUNNEL_ARGUMENT, INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT, INTEGRATION_HOST_TUNNEL_PORT_CHANNEL } from '../main/channels.js'
import { LIMITS } from '../contracts/index.js'
import { exposeHostRoutedNetwork } from './expose-fetch-route.js'
import { createHostNetBridge } from './integration-host-net.js'
import { createHostSecretsBridge } from './integration-host-secrets.js'
import { installHostSecrets } from './integration-host-secrets-world.js'
import { installHostTestValue, testValuesOf } from './integration-host-test-value.js'
import { createHostTunnel } from './integration-host-tunnel.js'
import { installHostNet } from './integration-host-net-world.js'
import { createHostNativeBridge } from './integration-host-native.js'
import { installHostNative } from './integration-host-native-world.js'
import { declaredEntry, declaredProvides } from './integration-host-launch.js'
import { inDeclaredDocument, openHost } from './integration-host-start.js'
import { createHostRuntime } from './integration-host-surface.js'
import { createSocketBridge } from './ports/socket-bridge.js'
import type { IpcRendererLike } from './ports/socket-bridge.js'
import { wrapPort } from './ports/socket.js'
import { installHostApi } from './integration-host-world.js'
import { installSurfaceCodeStream } from './surface/main-world-code-stream.js'
import { installSurfaceErrors } from './surface/main-world-errors.js'
import { installSurfaceSockets } from './surface/main-world-sockets.js'
import { installSurfaceUdp } from './surface/main-world-udp.js'

// A component's document, whatever its launch says, is given no page surface.
if (inDeclaredDocument() && !process.argv.some((argument) => argument.startsWith(INTEGRATION_HOST_COMPONENT_ARGUMENT))) {
  const tunnelPorts = process.argv.includes(INTEGRATION_HOST_TUNNEL_ARGUMENT) && process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
    ? createSocketBridge({ ipcRenderer: ipcRenderer as unknown as IpcRendererLike, portChannel: INTEGRATION_HOST_TUNNEL_PORT_CHANNEL, wrapPort })
    : undefined
  // A page may provide what the browser names for it.
  const runtime = createHostRuntime(declaredProvides(process.argv, INTEGRATION_HOST_PROVIDES_ARGUMENT), tunnelPorts === undefined ? undefined : (post) => createHostTunnel({ post, waitForPort: tunnelPorts.waitForPort, datagrams: process.argv.includes(INTEGRATION_HOST_TUNNEL_DATAGRAMS_ARGUMENT) }), process.argv.includes(INTEGRATION_HOST_AGENT_ARGUMENT))
  openHost(runtime, () => {
    const net = process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
    const limits = { readWindowBytes: LIMITS.readWindowBytes, writeWindowBytes: LIMITS.writeWindowBytes, inboundDatagramWindow: LIMITS.inboundDatagramWindow, outboundDatagramWindow: LIMITS.outboundDatagramWindow }
    // One synchronous stretch before any script of the page: the first makes the slot the others fill, and installHostApi removes it.
    contextBridge.executeInMainWorld({ func: installSurfaceErrors, args: [limits] })
    if (net) {
      for (const func of [installSurfaceSockets, installSurfaceUdp]) contextBridge.executeInMainWorld({ func, args: [limits] })
      contextBridge.executeInMainWorld({ func: installHostNet, args: [createHostNetBridge(runtime.tunnel)] })
    }
    // installHostApi takes `secrets` off the window, as it does the slot.
    contextBridge.executeInMainWorld({ func: installHostSecrets, args: [createHostSecretsBridge()] })
    if (process.argv.includes(INTEGRATION_HOST_NATIVE_ARGUMENT)) contextBridge.executeInMainWorld({ func: installHostNative, args: [createHostNativeBridge()] })
    const testValues = testValuesOf(process.env, declaredEntry(process.argv, INTEGRATION_HOST_PACKAGE_ARGUMENT))
    if (testValues !== undefined) contextBridge.executeInMainWorld({ func: installHostTestValue, args: [testValues] })
    contextBridge.executeInMainWorld({ func: installSurfaceCodeStream, args: [limits] })
    contextBridge.executeInMainWorld({ func: installHostApi, args: [runtime.bridge] })
    if (net) exposeHostRoutedNetwork()
  })
}
