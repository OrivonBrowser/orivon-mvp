// How the build's list names the IPFS package. Apart from the door because the build reads the list in plain Node, and the door is tied to Electron through the service it starts.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { IPFS_DECLARATION_ID } from './integration/declaration.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from './node/declaration.js'

/** The package `orivon.ipfs`, whose packet holds the node's page and the reader's: its site is `ipfs.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const IPFS_PACKET: PacketListing = {
  name: 'ipfs',
  address: IPFS_ADDRESS,
  ids: [IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' }
}
