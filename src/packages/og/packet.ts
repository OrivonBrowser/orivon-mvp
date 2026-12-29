// The `.og` package as the build reads it to make its site: the icon, the scripts bundled from their source, the second resolver's page, and the manifest that declares
// both resolvers. Read without Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { OG_ICON, OG_SCRIPT_PATH, ogManifest } from './integration/declaration.js'
import { OG_ICON_FILE } from './integration/pages.js'
import { OG_LIMO_DECLARATION, OG_LIMO_ENTRY, OG_LIMO_SCRIPT_PATH } from './limo/declaration.js'
import { OG_LIMO_PAGE } from './limo/pages.js'

export const packet: PacketContent = {
  pages: { [`/${OG_ICON}`]: OG_ICON_FILE, [`/${OG_LIMO_ENTRY}`]: OG_LIMO_PAGE },
  scripts: { [OG_SCRIPT_PATH]: 'src/packages/og/integration/host.ts', [OG_LIMO_SCRIPT_PATH]: 'src/packages/og/limo/host.ts' },
  manifest: (paths) => ogManifest(paths, [OG_LIMO_DECLARATION])
}
