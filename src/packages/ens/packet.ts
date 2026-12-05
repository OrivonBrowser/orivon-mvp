// The ENS package as the build reads it to make its site: the hidden page and the icon, the script bundled from its source, and the manifest that declares the resolver.
// Read without Electron (`../../main/preinstalled/README.md` says what the build checks), so it imports nothing of `main/`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ENS_ENTRY, ENS_ICON, ENS_SCRIPT_PATH, ensManifest } from './integration/declaration.js'
import { ENS_ICON_FILE, ENS_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${ENS_ENTRY}`]: ENS_PAGE, [`/${ENS_ICON}`]: ENS_ICON_FILE },
  scripts: { [ENS_SCRIPT_PATH]: 'src/packages/ens/integration/host.ts' },
  manifest: ensManifest
}
