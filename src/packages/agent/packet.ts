// The files of the agent package's site, for the build to put together and pre-install (`../../main/preinstalled/README.md`): the hidden page, the panel, the
// stylesheet, the scripts of the two pages and of the worker that bundles a site, and the manifest that declares the agent. Nothing here is tied to
// Electron: the build runs this file in a plain context.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { AGENT_ENTRY, AGENT_ICON, AGENT_PANEL, BUILD_WORKER_PATH, agentManifest } from './integration/declaration.js'
import icon from './icon.svg?raw'
import { HOST_PAGE, PANEL_CSS, PANEL_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${AGENT_ENTRY}`]: HOST_PAGE, [`/${AGENT_PANEL}`]: PANEL_PAGE, '/panel.css': PANEL_CSS, [`/${AGENT_ICON}`]: icon },
  scripts: {
    '/host.js': 'src/packages/agent/integration/host.ts',
    '/panel.js': 'src/packages/agent/integration/panel.ts',
    [BUILD_WORKER_PATH]: 'src/packages/agent/integration/build/worker.ts'
  },
  manifest: agentManifest
}
