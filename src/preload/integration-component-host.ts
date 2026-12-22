// The preload of a component's host document, and of nothing else: a page host is given `integration-host.ts`, which does not carry
// the component Worker's runtime. It runs in the host's main frame only, and only when the document is exactly the entry the host
// was declared to run and was launched with a component it can read. The document is the browser's own and runs no page script, so
// nothing is stood on its `window`: each code the component answers is provided from this isolated world, which also holds the
// sockets its Worker is given. It is never given `provideTunnel` or the `agent` members.
import { ipcRenderer } from 'electron'
import { INTEGRATION_HOST_EGRESS_CHANNEL, INTEGRATION_HOST_NET_ARGUMENT } from '../main/channels.js'
import { parseComponentLaunch } from '../main/integration-host/component-launch.js'
import { installProvidedCallSeam, provideComponent } from './integration-host-component.js'
import { createHostNetBridge } from './integration-host-net.js'
import { inDeclaredDocument, openHost } from './integration-host-start.js'
import { createHostRuntime } from './integration-host-surface.js'

const launch = inDeclaredDocument() ? parseComponentLaunch(process.argv) : undefined
if (launch !== undefined) {
  // A component's document provides exactly the codes and functions it was launched with.
  const runtime = createHostRuntime(launch.codes, undefined, false)
  // Only a component of a type that reaches the network, in a host started with that reach, can be given sockets; each start of its
  // Worker asks the browser again whether the integration holds them now.
  const network = launch.egress && process.argv.includes(INTEGRATION_HOST_NET_ARGUMENT)
    ? { bridge: createHostNetBridge(), holds: async () => await ipcRenderer.invoke(INTEGRATION_HOST_EGRESS_CHANNEL) === true }
    : undefined
  installProvidedCallSeam(provideComponent(runtime, launch, undefined, network))
  openHost(runtime)
}
