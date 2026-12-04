// The files of this package's site, as the build reads them to make the packet `orivon.helios` (`src/main/preinstalled/`): the hidden page and the script bundled from its source, the
// package's own page and the manifest that declares the node. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { HELIOS_ENTRY, HELIOS_GUI, HELIOS_SCRIPT_PATH, heliosManifest } from './integration/declaration.js'
import { HELIOS_ABOUT_PAGE, HELIOS_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${HELIOS_ENTRY}`]: HELIOS_PAGE, [`/${HELIOS_GUI}`]: HELIOS_ABOUT_PAGE },
  scripts: { [HELIOS_SCRIPT_PATH]: 'src/packages/helios/integration/helios-host.ts' },
  manifest: heliosManifest
}
