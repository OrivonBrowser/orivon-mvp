// The files of this package's site, as the build reads them to make the packet `orivon.helios` (`src/main/preinstalled/`): the hidden page and the script bundled from its source, the
// package's own page with its script, the mark, the WebAssembly of Ethereum's Helios, Gnosis Chain's two files of Helios as they are, and the manifest that declares the node. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`, where the mark is a Vite import.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import heliosMark from './icons/helios.png?inline'
import { ETHEREUM_WASM_PATH, GNOSIS_GLUE_PATH, GNOSIS_WASM_PATH, HELIOS_ENTRY, HELIOS_GUI, HELIOS_GUI_SCRIPT_PATH, HELIOS_ICON, HELIOS_SCRIPT_PATH, heliosManifest } from './integration/declaration.js'
import { HELIOS_ABOUT_PAGE, HELIOS_PAGE } from './integration/pages.js'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: { [`/${HELIOS_ENTRY}`]: HELIOS_PAGE, [`/${HELIOS_GUI}`]: HELIOS_ABOUT_PAGE, [`/${HELIOS_ICON}`]: bytesOfDataUrl(heliosMark) },
  scripts: { [HELIOS_SCRIPT_PATH]: 'src/packages/helios/integration/helios-host.ts', [HELIOS_GUI_SCRIPT_PATH]: 'src/packages/helios/integration/gui.ts' },
  // Ethereum's WebAssembly as the npm package ships it, and Gnosis Chain's light client, Orivon's own build of Helios, as the build fetched it: the packet's hash covers the bytes the page runs.
  files: { [ETHEREUM_WASM_PATH]: 'node_modules/@a16z/helios/pkg/index_bg.wasm', [GNOSIS_GLUE_PATH]: 'resources/gnosis-light-client/index.js', [GNOSIS_WASM_PATH]: 'resources/gnosis-light-client/index_bg.wasm' },
  manifest: heliosManifest
}
