// What the wallet package gives the build to become a packet (`src/main/shipped-bundle/packet.ts`): the three pages, the sources of the three page scripts, and the manifest. The build reads this
// file without Electron, so it imports nothing of the browser's main process.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { ETH_HOST_ENTRY, ETH_HOST_SCRIPT_PATH, HOST_ENTRY, HOST_SCRIPT_PATH, PANEL_ENTRY, PANEL_SCRIPT_PATH, walletManifest } from './integration/declaration.js'
import { ETH_HOST_PAGE, HOST_PAGE, PANEL_PAGE } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${HOST_ENTRY}`]: HOST_PAGE, [`/${PANEL_ENTRY}`]: PANEL_PAGE, [`/${ETH_HOST_ENTRY}`]: ETH_HOST_PAGE },
  scripts: {
    [HOST_SCRIPT_PATH]: 'src/packages/wallet/account/host.ts',
    [PANEL_SCRIPT_PATH]: 'src/packages/wallet/account/panel.ts',
    [ETH_HOST_SCRIPT_PATH]: 'src/packages/wallet/eth/host.ts'
  },
  manifest: walletManifest
}
