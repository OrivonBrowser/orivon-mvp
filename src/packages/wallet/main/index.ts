// The one door core uses to reach the wallet package: the listing that names its packet, for `../../../main/preinstalled/packets.ts`. A build lists the packet in that file and no other core
// file imports anything of the package. Nothing here is tied to Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ACCOUNT_DECLARATION_ID, WALLET_ADDRESS, WALLET_NAME } from '../integration/declaration.js'

/** The wallet as a packet: its folder, the name it is added from, the declaration it adds (the links row is in the packet too, and a listing that names its id adds it), and its publisher (`orivon.eth`'s owner, as the listing of any package under that name records it). */
export const WALLET_PACKET: PacketListing = {
  name: WALLET_NAME,
  address: WALLET_ADDRESS,
  ids: [ACCOUNT_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
