// How the build's list names the IPFS package. Apart from the door because the build reads the list in plain Node, and the door is tied to Electron through the service it starts.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { GATEWAYS_ROW, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from './integration/declaration.js'
import { IPFS_ADDRESS, IPFS_NODE_DECLARATION_ID } from './node/declaration.js'
import { IPFS_TUNNEL_DECLARATION_ID } from './tunnel/declaration.js'
import { IPFS_PINNING_DECLARATION_ID, PINNING_CARRIED_SECRET } from './pinning/declaration.js'
import { EARLIER_NODE_FOLDER, EARLIER_NODE_KEY, EARLIER_NODE_STATE } from './earlier-node.js'
import { EARLIER_SETTINGS_STATE, EARLIER_SETTING_KEYS, NODE_SETTINGS_CARRY, NODE_SETTINGS_FILE, NODE_SETTINGS_STATE } from './node-settings-file.js'

/** The package `orivon.ipfs`, whose packet holds the node's page, the reader's, the page that reads for a site on a tunnel and the pinning client's: its site is `ipfs.orivon.eth`, and the name's controller is the publisher the build records for it. */
export const IPFS_PACKET: PacketListing = {
  name: 'ipfs',
  address: IPFS_ADDRESS,
  ids: [IPFS_NODE_DECLARATION_ID, IPFS_DECLARATION_ID, IPFS_TUNNEL_DECLARATION_ID, IPFS_PINNING_DECLARATION_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  // The node's row and the gateways' row stood in the load order under these ids before the reader declared them: a person who had either Off finds it Off. A person who had chosen
  // the public gateways in Settings (`web3.ipfsSource`, which the load order replaced) finds the node Off and the gateways On, unless the file held an order of its own.
  carries: [
    { from: 'ipfs-node', declaration: IPFS_DECLARATION_ID, record: IPFS_RECORD, row: NODE_ROW, setting: { key: 'web3.ipfsSource', when: 'gateways', mode: 'off', yieldsToOrder: true } },
    { from: 'ipfs-gateways', declaration: IPFS_DECLARATION_ID, record: IPFS_RECORD, row: GATEWAYS_ROW, setting: { key: 'web3.ipfsSource', when: 'gateways', mode: 'on', yieldsToOrder: true } },
    // An earlier version kept the node's repository in a folder of the profile and sealed its keys with a secret of a credential file beside it; the node's page takes both, and the earlier copies go once it holds them.
    { file: EARLIER_NODE_FOLDER, to: IPFS_NODE_DECLARATION_ID, state: EARLIER_NODE_STATE },
    { secret: EARLIER_NODE_KEY, to: IPFS_NODE_DECLARATION_ID, state: EARLIER_NODE_STATE, encoding: 'hex' },
    // The node's settings are the node page's own now: it keeps them in its storage and takes the profile's file once.
    { file: NODE_SETTINGS_CARRY, to: IPFS_NODE_DECLARATION_ID, state: NODE_SETTINGS_STATE },
    // An earlier version kept the node's switches, the relay and the choice of opening a port in the browser's own settings; the node's page takes each the person changed once, and the browser puts it back to its default.
    ...Object.values(EARLIER_SETTING_KEYS).map((setting) => ({ setting, to: IPFS_NODE_DECLARATION_ID, state: EARLIER_SETTINGS_STATE })),
    // An earlier version kept the connection to the person's pinning service in the browser's credential vault; the pinning client's page takes it, sealed for that page, and the vault's entry goes once the page holds it.
    { secret: PINNING_CARRIED_SECRET, to: IPFS_PINNING_DECLARATION_ID }
  ],
  // The node's settings are the person's choices for the package, so a private window starts with the profile's copy.
  preferenceFiles: [NODE_SETTINGS_FILE]
}
