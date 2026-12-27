// The `.wei` package as the build reads it to make its site: the icon, the script bundled from its source, and the manifest that declares the resolver. Read without
// Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { WEI_ICON, WEI_SCRIPT_PATH, weiManifest } from './integration/declaration.js'
import { WEI_ICON_FILE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${WEI_ICON}`]: WEI_ICON_FILE },
  scripts: { [WEI_SCRIPT_PATH]: 'src/packages/wei/integration/host.ts' },
  manifest: weiManifest
}
