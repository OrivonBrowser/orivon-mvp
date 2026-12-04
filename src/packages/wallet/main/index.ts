// The one door core uses to reach the wallet package: the listing that names its packet, for `../../preinstalled.ts`. A build lists the packet in that file and no other core
// file imports anything of the package. Nothing here is tied to Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ACCOUNT_DECLARATION_ID, WALLET_ADDRESS, WALLET_NAME } from '../integration/declaration.js'
import { LIST_IDS, LIST_STARTS } from '../integration/lists.js'

/** The wallet as a packet: its folder, the name it is added from, the declarations it adds (the Account and the Address lists), how the lists' rows start, and its publisher (`orivon.eth`'s owner, as the listing of any package under that name records it). */
export const WALLET_PACKET: PacketListing = {
  name: WALLET_NAME,
  address: WALLET_ADDRESS,
  ids: [ACCOUNT_DECLARATION_ID, ...LIST_IDS],
  starts: LIST_STARTS,
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}

/** What a build pre-installs of the wallet while the browser still has its own Account: the Address lists, not the Account. */
export const WALLET_PREINSTALLED: PacketListing = { ...WALLET_PACKET, ids: LIST_IDS }
