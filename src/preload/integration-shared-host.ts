// The preload of a page that runs hosts as Workers (src/main/integration-host/shared-page.ts), and of nothing else. It works in the main frame at the exact
// address of that page only, and stands nothing in the page: the document is the browser's and runs no script of its own.
import { ipcRenderer } from 'electron'
import { INTEGRATION_HOST_READY_CHANNEL, INTEGRATION_SHARED_END_CHANNEL, INTEGRATION_SHARED_REPORT_CHANNEL, INTEGRATION_SHARED_START_CHANNEL } from '../main/channels.js'
import { SHARED_HOST_URL } from '../main/integration-host/shared-wire.js'
import type { SharedStart } from '../main/integration-host/shared-wire.js'
import { inMainFrame } from './frame.js'
import { testValuesOf } from './integration-host-test-value.js'
import { createSharedPage } from './integration-shared-page.js'
import type { PageWorker } from './integration-shared-page.js'

if (inMainFrame() && location.href === SHARED_HOST_URL) {
  const page = createSharedPage({
    makeWorker: (url) => new Worker(url) as unknown as PageWorker,
    report: (message) => { ipcRenderer.send(INTEGRATION_SHARED_REPORT_CHANNEL, message) },
    testValueOf: (packageName) => testValuesOf(process.env, packageName)
  })
  ipcRenderer.on(INTEGRATION_SHARED_START_CHANNEL, (event, start: SharedStart) => {
    const port = event.ports[0]
    if (port !== undefined) page.start(start, port)
  })
  ipcRenderer.on(INTEGRATION_SHARED_END_CHANNEL, (_event, id: number) => { page.end(id) })
  ipcRenderer.send(INTEGRATION_HOST_READY_CHANNEL)
}
