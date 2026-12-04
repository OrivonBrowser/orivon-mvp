// The `.og` package as the build reads it to make its site: the hidden page and the icon, the script bundled from its source, and the manifest that declares the
// resolver. Read without Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { OG_ENTRY, OG_ICON, OG_SCRIPT_PATH, ogManifest } from './integration/declaration.js'
import { OG_ICON_FILE, OG_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${OG_ENTRY}`]: OG_PAGE, [`/${OG_ICON}`]: OG_ICON_FILE },
  scripts: { [OG_SCRIPT_PATH]: 'src/packages/og/integration/host.ts' },
  manifest: ogManifest
}
