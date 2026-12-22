// The files of this package's site, as the build reads them to make the packet `orivon.uniswap` (`src/main/preinstalled/`): the hidden page, the script bundled from its source,
// the picture, and the manifest that declares the payment integration. Nothing here is tied to Electron: the build bundles this file and runs it in a `node:vm`.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { SWAP_ENTRY, SWAP_ICON, SWAP_SCRIPT_PATH, uniswapManifest } from './integration/declaration.js'
import { SWAP_PAGE } from './integration/pages.js'
import icon from './icon.svg?raw'

/** The page script's source, relative to the repository root. */
const SWAP_HOST_SOURCE = 'src/packages/uniswap/integration/swap-host.ts'

export const packet: PacketContent = {
  pages: { [`/${SWAP_ENTRY}`]: SWAP_PAGE, [`/${SWAP_ICON}`]: icon },
  scripts: { [SWAP_SCRIPT_PATH]: SWAP_HOST_SOURCE },
  manifest: uniswapManifest
}
