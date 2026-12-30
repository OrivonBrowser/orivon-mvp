// The preload of a package's own page when the package names the declaration that draws it (`PackageInfo.guiHost`), and of nothing else. It runs in the page's main frame only, and stands
// `window.orivonIntegration` only when the document is exactly the page the browser opened. What the page is given is that declaration's `use` and nothing more: no `provide`, `net`,
// `secrets`, report, refusal or tunnel, none of which this preload ever installs. A call goes over a port only this isolated world holds, to the browser, which answers it as it answers the
// declaration's own page (src/main/integration-host/package-gui-channel.ts). Nothing here is shared with the page's origin's other documents: what the page types or sends travels
// in this renderer and over that port, and is never written to the origin's storage or its BroadcastChannel by this surface.
// Where the declaration is granted `web.embed`, the page's `<webview>` elements are told of a window or a download their page asked for (`embed-event-relay.ts`), as an app's are.
// The page's sandbox lets it open no window, so a link with a target and `window.open` are sent to the browser as an address, which opens a tab or does nothing (`package-gui-links.ts`).
import { contextBridge, ipcRenderer } from 'electron'
import { INTEGRATION_GUI_LINK_CHANNEL, INTEGRATION_GUI_PORT_CHANNEL, INTEGRATION_GUI_URL_ARGUMENT } from '../main/channels.js'
import { LIMITS } from '../contracts/index.js'
import { installEmbedEventRelay } from './embed-event-relay.js'
import { inMainFrame } from './frame.js'
import { createHostRuntime } from './integration-host-surface.js'
import { installHostApi } from './integration-host-world.js'
import { installSurfaceCodeStream } from './surface/main-world-code-stream.js'
import { installSurfaceErrors } from './surface/main-world-errors.js'

/** Runs in the page's own world, from its source text. No window is returned: the tab is the browser's and the page holds nothing of it. */
function openThroughTheBrowser (ask: (address: string) => void): void {
  'strict in the page'
  window.open = (address?: string | URL): null => {
    if (address !== undefined && String(address) !== '') ask(new URL(String(address), document.baseURI).href)
    return null
  }
}

const expected = process.argv.find((argument) => argument.startsWith(INTEGRATION_GUI_URL_ARGUMENT))?.slice(INTEGRATION_GUI_URL_ARGUMENT.length)

if (inMainFrame() && expected !== undefined && location.href === expected) {
  // A page provides nothing: the runtime is made with no code it may provide, and the main-world installer is told it is the calling half only.
  const runtime = createHostRuntime({})
  ipcRenderer.on(INTEGRATION_GUI_PORT_CHANNEL, (event) => {
    const port = event.ports[0]
    if (port !== undefined) runtime.accept(port as unknown as Parameters<typeof runtime.accept>[0])
  })
  // Bubbling, so a page that handles the click itself keeps it; `isTrusted` leaves out a click a script makes.
  window.addEventListener('click', (event) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return
    const link = event.composedPath().find((node): node is HTMLAnchorElement => node instanceof HTMLAnchorElement && node.href !== '')
    if (link === undefined || ['', '_self', '_top', '_parent'].includes((link.target || (document.querySelector('base')?.target ?? '')).toLowerCase())) return
    event.preventDefault()
    ipcRenderer.send(INTEGRATION_GUI_LINK_CHANNEL, link.href)
  })
  try {
    contextBridge.executeInMainWorld({ func: openThroughTheBrowser, args: [(address: string) => { ipcRenderer.send(INTEGRATION_GUI_LINK_CHANNEL, address) }] })
    for (const func of [installSurfaceErrors, installSurfaceCodeStream]) contextBridge.executeInMainWorld({ func, args: [LIMITS] })
    contextBridge.executeInMainWorld({ func: installHostApi, args: [runtime.bridge, undefined, true] })
    installEmbedEventRelay()
    // Tells the browser the surface stands, so it hands over the channel: a page with no surface is never given one.
    ipcRenderer.send(INTEGRATION_GUI_PORT_CHANNEL)
  } catch (error) {
    console.error('[orivon] the package page\'s calling surface was not installed', error)
  }
}
