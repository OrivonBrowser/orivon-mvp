// What the wallet package gives the build to become a packet (`src/main/shipped-bundle/packet.ts`): the pages (the Account's two and one for each Address list), the sources of the page scripts, and the manifest. The build reads this
// file without Electron, so it imports nothing of the browser's main process.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { HOST_ENTRY, HOST_SCRIPT_PATH, PANEL_ENTRY, PANEL_SCRIPT_PATH, walletManifest } from './integration/declaration.js'
import { LISTS_SCRIPT_PATH, WALLET_LISTS, listEntry } from './integration/lists.js'
import { HOST_PAGE, PANEL_PAGE, listPage } from './integration/pages.js'

export const packet: PacketContent = {
  pages: { [`/${HOST_ENTRY}`]: HOST_PAGE, [`/${PANEL_ENTRY}`]: PANEL_PAGE, ...Object.fromEntries(WALLET_LISTS.map((list) => [`/${listEntry(list.id)}`, listPage(list.name)])) },
  scripts: { [HOST_SCRIPT_PATH]: 'src/packages/wallet/account/host.ts', [PANEL_SCRIPT_PATH]: 'src/packages/wallet/account/panel.ts', [LISTS_SCRIPT_PATH]: 'src/packages/wallet/lists/host.ts' },
  manifest: walletManifest
}
