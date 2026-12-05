// The files of this package's site, as the build reads them to make the packet `orivon.helios` (`src/main/preinstalled/`): the hidden page and the script bundled from its source, the
// package's own page with its script, the mark and the manifest that declares the node. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`, where the mark is a Vite import.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import heliosMark from './icons/helios.png?inline'
import { HELIOS_ENTRY, HELIOS_GUI, HELIOS_GUI_SCRIPT_PATH, HELIOS_ICON, HELIOS_SCRIPT_PATH, heliosManifest } from './integration/declaration.js'
import { HELIOS_ABOUT_PAGE, HELIOS_PAGE } from './integration/pages.js'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: { [`/${HELIOS_ENTRY}`]: HELIOS_PAGE, [`/${HELIOS_GUI}`]: HELIOS_ABOUT_PAGE, [`/${HELIOS_ICON}`]: bytesOfDataUrl(heliosMark) },
  scripts: { [HELIOS_SCRIPT_PATH]: 'src/packages/helios/integration/helios-host.ts', [HELIOS_GUI_SCRIPT_PATH]: 'src/packages/helios/integration/gui.ts' },
  manifest: heliosManifest
}
