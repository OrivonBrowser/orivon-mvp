// The Unstoppable Domains package as the build reads it to make its site: the icon, the hidden page, its script bundled from its source, and the manifest that declares the
// resolver. Read without Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { UNSTOPPABLE_ENTRY, UNSTOPPABLE_ICON, UNSTOPPABLE_SCRIPT_PATH, unstoppableManifest } from './integration/declaration.js'
import { UNSTOPPABLE_ICON_FILE, UNSTOPPABLE_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${UNSTOPPABLE_ICON}`]: UNSTOPPABLE_ICON_FILE, [`/${UNSTOPPABLE_ENTRY}`]: UNSTOPPABLE_PAGE },
  scripts: { [UNSTOPPABLE_SCRIPT_PATH]: 'src/packages/unstoppable/integration/host.ts' },
  manifest: unstoppableManifest
}
