// The one door core uses to reach the EthFS package: the listing of its packet, which `../../preinstalled.ts` adds to the list of the sites a build pre-installs. The package's files are
// built from `../packet.ts`, and what the browser does with them is the install every added integration takes. Nothing here is tied to Electron.
import type { PacketListing } from '../../../main/shipped-bundle/packet.js'
import { ETHFS_ADDRESS, ETHFS_DECLARATION_ID, ETHFS_NODE_ID } from '../integration/declaration.js'

/** The package `orivon.ethfs`, a protocol integration for `eth://` and the network node of `ETHFS_0_1`: its site is `ethfs.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const ETHFS_PACKET: PacketListing = {
  name: 'ethfs',
  address: ETHFS_ADDRESS,
  ids: [ETHFS_DECLARATION_ID, ETHFS_NODE_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
