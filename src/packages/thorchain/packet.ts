// The files of this package's site, as the build reads them to make the packet `orivon.thorchain` (`src/main/preinstalled/`): the hidden page, the script bundled from its source,
// the picture, and the manifest that declares the THORNode integration. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`, where the picture
// is a Vite import and there is no `require`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { SWAP_ENTRY, SWAP_SCRIPT_PATH, THORNODE_ENTRY, THORNODE_ICON, THORNODE_SCRIPT_PATH, thorchainManifest } from './integration/declaration.js'
import { SWAP_PAGE, THORNODE_PAGE } from './integration/pages.js'
import icon from './icon.png?inline'

/** The page scripts' sources, relative to the repository root. */
const THORNODE_HOST_SOURCE = 'src/packages/thorchain/integration/thornode-host.ts'
const SWAP_HOST_SOURCE = 'src/packages/thorchain/integration/swap-host.ts'

/** The bytes of a `data:` URL that carries base64, which is how Vite inlines a PNG. */
const bytesOfDataUrl = (url: string): Uint8Array => Uint8Array.from(atob(url.slice(url.indexOf(',') + 1)), (char) => char.charCodeAt(0))

export const packet: PacketContent = {
  pages: { [`/${THORNODE_ENTRY}`]: THORNODE_PAGE, [`/${SWAP_ENTRY}`]: SWAP_PAGE, [`/${THORNODE_ICON}`]: bytesOfDataUrl(icon) },
  scripts: { [THORNODE_SCRIPT_PATH]: THORNODE_HOST_SOURCE, [SWAP_SCRIPT_PATH]: SWAP_HOST_SOURCE },
  manifest: thorchainManifest
}
