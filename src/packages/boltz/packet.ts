// The Boltz package's site as the build reads it, without Electron: the hidden pages of the node and of the swap, their scripts bundled from `integration/boltz-host.ts` and `integration/swap-host.ts`, the icon and the manifest that declares the
// two. The build hashes these as a bundle and writes them beside the main build; a profile's first start adds the node from them as an added integration is added (`../../main/preinstalled/`).
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { BOLTZ_ENTRY, BOLTZ_ICON_PATH, BOLTZ_SCRIPT_PATH, SWAP_ENTRY, SWAP_SCRIPT_PATH, boltzManifest } from './integration/declaration.js'
import { BOLTZ_ICON } from './integration/icon.js'
import { BOLTZ_PAGE, SWAP_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${BOLTZ_ENTRY}`]: BOLTZ_PAGE, [`/${SWAP_ENTRY}`]: SWAP_PAGE, [`/${BOLTZ_ICON_PATH}`]: BOLTZ_ICON },
  scripts: { [BOLTZ_SCRIPT_PATH]: 'src/packages/boltz/integration/boltz-host.ts', [SWAP_SCRIPT_PATH]: 'src/packages/boltz/integration/swap-host.ts' },
  manifest: boltzManifest
}
