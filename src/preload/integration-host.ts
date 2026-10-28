// The preload of a sealed integration host (src/main/integration-host/), and of nothing else. It runs in the host's main
// frame only, and exposes `window.orivonIntegration` only when the document is exactly the entry the host was declared to
// run, so a host that was ever navigated elsewhere gets nothing. The main end of the channel is handed over as a port the
// page cannot reach: it stays in this isolated world behind the closures that are exposed (T17).
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_READY_CHANNEL } from '../main/channels.js'
import { inMainFrame } from './frame.js'
import { createHostRuntime, declaredEntry, isDeclaredEntry } from './integration-host-surface.js'

if (inMainFrame() && isDeclaredEntry(location.href, declaredEntry(process.argv, INTEGRATION_HOST_ENTRY_ARGUMENT))) {
  const runtime = createHostRuntime()
  ipcRenderer.on(INTEGRATION_HOST_PORT_CHANNEL, (event) => {
    const port = event.ports[0]
    if (port !== undefined) runtime.accept(port)
  })
  contextBridge.exposeInMainWorld('orivonIntegration', runtime.surface)
  ipcRenderer.send(INTEGRATION_HOST_READY_CHANNEL)
}
