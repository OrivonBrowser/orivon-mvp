// What the two preloads of a sealed integration host do alike: decide whether this is the declared document, take the port of the
// channel and report ready.
import { ipcRenderer } from 'electron'
import { INTEGRATION_HOST_ENTRY_ARGUMENT, INTEGRATION_HOST_PORT_CHANNEL, INTEGRATION_HOST_READY_CHANNEL } from '../main/channels.js'
import { inMainFrame } from './frame.js'
import { declaredEntry, isDeclaredEntry } from './integration-host-launch.js'
import type { HostRuntime } from './integration-host-surface.js'

/** The main frame of exactly the entry the host was declared to run. */
export function inDeclaredDocument (): boolean {
  return inMainFrame() && isDeclaredEntry(location.href, declaredEntry(process.argv, INTEGRATION_HOST_ENTRY_ARGUMENT))
}

/** Gives `runtime` the port the browser delivers, runs `stand`, and reports ready only when it returned. */
export function openHost (runtime: HostRuntime, stand: () => void = () => {}): void {
  ipcRenderer.on(INTEGRATION_HOST_PORT_CHANNEL, (event) => {
    const port = event.ports[0]
    if (port !== undefined) runtime.accept(port as unknown as Parameters<typeof runtime.accept>[0])
  })
  try {
    stand()
    // A host with no way to stand the surface is not reported ready, so it never opens and is never given a channel.
    ipcRenderer.send(INTEGRATION_HOST_READY_CHANNEL)
  } catch (error) {
    console.error('[orivon] the integration surface was not installed', error)
  }
}
