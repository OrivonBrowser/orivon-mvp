// What the wallet package gives the build to become a packet (`src/main/shipped-bundle/packet.ts`): the pages (the Account's two, the Ethereum, Bitcoin and Nostr Cryptos' one each, the links row's one and one for each Address list), the sources of the page scripts, the marks the rows wear (`icons/`), and the manifest. The build reads this
// file without Electron, so it imports nothing of the browser's main process.
import type { PacketContent } from '../../main/shipped-bundle/packet.js'
import { BTC_HOST_ENTRY, BTC_HOST_SCRIPT_PATH, ETH_HOST_ENTRY, ETH_HOST_SCRIPT_PATH, HOST_ENTRY, HOST_SCRIPT_PATH, LINKS_ENTRY, LINKS_SCRIPT_PATH, NOSTR_HOST_ENTRY, NOSTR_HOST_SCRIPT_PATH, PANEL_ENTRY, PANEL_SCRIPT_PATH, walletManifest } from './integration/declaration.js'
import { LISTS_SCRIPT_PATH, WALLET_LISTS, listEntry } from './integration/lists.js'
import { MARK_PATHS } from './integration/marks.js'
import { BTC_HOST_PAGE, ETH_HOST_PAGE, HOST_PAGE, LINKS_PAGE, NOSTR_HOST_PAGE, PANEL_PAGE, listPage } from './integration/pages.js'

export const packet: PacketContent = {
  pages: {
    [`/${HOST_ENTRY}`]: HOST_PAGE,
    [`/${PANEL_ENTRY}`]: PANEL_PAGE,
    [`/${ETH_HOST_ENTRY}`]: ETH_HOST_PAGE,
    [`/${BTC_HOST_ENTRY}`]: BTC_HOST_PAGE,
    [`/${NOSTR_HOST_ENTRY}`]: NOSTR_HOST_PAGE,
    [`/${LINKS_ENTRY}`]: LINKS_PAGE,
    ...Object.fromEntries(WALLET_LISTS.map((list) => [`/${listEntry(list.id)}`, listPage(list.name)]))
  },
  scripts: {
    [HOST_SCRIPT_PATH]: 'src/packages/wallet/account/host.ts',
    [PANEL_SCRIPT_PATH]: 'src/packages/wallet/account/panel.ts',
    [ETH_HOST_SCRIPT_PATH]: 'src/packages/wallet/eth/host.ts',
    [BTC_HOST_SCRIPT_PATH]: 'src/packages/wallet/btc/host.ts',
    [NOSTR_HOST_SCRIPT_PATH]: 'src/packages/wallet/nostr/host.ts',
    [LINKS_SCRIPT_PATH]: 'src/packages/wallet/links/host.ts',
    [LISTS_SCRIPT_PATH]: 'src/packages/wallet/lists/host.ts'
  },
  files: Object.fromEntries(MARK_PATHS.map((path) => [`/${path}`, `src/packages/wallet/${path}`])),
  manifest: walletManifest
}
