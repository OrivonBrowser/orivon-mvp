// The one door core uses to reach the nodes package: the listing that names it among the packets this build pre-installs. Nothing else under src/packages/nodes/ is imported
// from outside it. Not tied to Electron: the build imports it to make the packet's files.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { BITCOIN_DECLARATION_ID, NODES_ADDRESS, PRICES_DECLARATION_ID } from '../integration/declaration.js'

/** The nodes package as the build lists it: the site `nodes.orivon.eth`, both declarations added, published by the account that controls `orivon.eth`'s names. */
export const NODES_PACKET: PacketListing = {
  name: 'nodes',
  address: NODES_ADDRESS,
  ids: [BITCOIN_DECLARATION_ID, PRICES_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
