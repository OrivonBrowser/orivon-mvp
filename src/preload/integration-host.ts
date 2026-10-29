// The preload of a sealed integration host (src/main/integration-host/), and of nothing else. It runs in the host's main
// frame only, and stands `window.orivonIntegration` only when the document is exactly the entry the host was declared to
// run, so a host that was ever navigated elsewhere gets nothing. The main end of the channel is handed over as a port the
// page cannot reach: it stays in this isolated world behind the closures that are handed to the main-world installer (T17).
// A page host the browser launched with INTEGRATION_HOST_NET_ARGUMENT, because its own declaration reaches the network and holds that
// reach, is given `net` as well, and the routed fetch over it. A component's document never is.
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_NET_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_READY_CHANNEL } from '../main/channels.js'
import { LIMITS } from '../contracts/index.js'
import { parseComponentLaunch } from '../main/integration-host/component-launch.js'
import { exposeHostRoutedNetwork } from './expose-fetch-route.js'
import { inMainFrame } from './frame.js'
import { createHostNetBridge } from './integration-host-net.js'
import { installHostNet } from './integration-host-net-world.js'
import { installProvidedCallSeam, provideComponent } from './integration-host-component.js'
import { createHostRuntime, declaredEntry, isDeclaredEntry } from './integration-host-surface.js'
import { installHostApi } from './integration-host-world.js'
import { installStreamBuilders } from './surface/main-world-streams.js'

if (inMainFrame() && isDeclaredEntry(location.href, declaredEntry(process.argv, INTEGRATION_HOST_ENTRY_ARGUMENT))) {
  const runtime = createHostRuntime()
  const launch = parseComponentLaunch(process.argv)
  if (launch !== undefined) {
    installProvidedCallSeam(provideComponent(runtime, launch))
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
          args: [createHostNetBridge(), { readWindowBytes: LIMITS.readWindowBytes, writeWindowBytes: LIMITS.writeWindowBytes, inboundDatagramWindow: LIMITS.inboundDatagramWindow, outboundDatagramWindow: LIMITS.outboundDatagramWindow }]
        })
      }
      contextBridge.executeInMainWorld({ func: installHostApi, args: [runtime.bridge] })
      if (net) exposeHostRoutedNetwork()
    }
    // A host with no way to stand the surface is not reported ready, so it never opens and is never given a channel.
    ipcRenderer.send(INTEGRATION_HOST_READY_CHANNEL)
  } catch (error) {
    console.error('[orivon] the integration surface was not installed', error)
  }
}
