// How the build's list names the IPFS package. Apart from the door because the build reads the list in plain Node, and the door is tied to Electron through the service it starts.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { GATEWAYS_ROW, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from './integration/declaration.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from './node/declaration.js'
import { NODE_SETTINGS_FILE } from './node-settings-file.js'

/** The package `orivon.ipfs`, whose packet holds the node's page and the reader's: its site is `ipfs.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const IPFS_PACKET: PacketListing = {
  name: 'ipfs',
  address: IPFS_ADDRESS,
  ids: [IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  // The node's row and the gateways' row stood in the load order under these ids before the reader declared them: a person who had either Off finds it Off.
  carries: [
    { from: 'ipfs-node', declaration: IPFS_DECLARATION_ID, record: IPFS_RECORD, row: NODE_ROW },
    { from: 'ipfs-gateways', declaration: IPFS_DECLARATION_ID, record: IPFS_RECORD, row: GATEWAYS_ROW }
  ],
  // The node's settings are the person's choices for the package, so a private window starts with the profile's copy.
  preferenceFiles: [NODE_SETTINGS_FILE]
}
