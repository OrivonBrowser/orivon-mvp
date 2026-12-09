// How the build's list names the Swarm package, apart from the door because the build reads the list in plain Node and the door is tied to Electron: the site its integrations are added from, which of them are added, and who publishes it. The name's controller is the publisher the build records for it.
import type { PacketListing } from '../../main/shipped-bundle/packet.js'
import { OWN_NODE_FILE, OWN_NODE_TOKEN_SECRET, SWARM_NODE_ID, SWARM_PACKAGE, SWARM_READER_ID, SWARM_RECORD } from './integration/declaration.js'

export const SWARM_PACKET: PacketListing = {
  name: SWARM_PACKAGE,
  address: 'swarm.orivon.eth',
  ids: [SWARM_NODE_ID, SWARM_READER_ID],
  publisher: { kind: 'owner', owner: '0x0c8b0442753e888b6261bc94a02cefed4c56b90c' },
  // The node's row stood in the load order under this id before the reader declared its own row, and a Settings switch decided whether the node may run: a person who had either Off finds the reader's row Off.
  carries: [
    { from: 'swarm-node', declaration: SWARM_READER_ID, record: SWARM_RECORD, setting: { key: 'web3.swarmNode', when: false, mode: 'off' } },
    // The node a person named, which the browser kept in the profile, is kept by the node's page now: its setting and its token move into the page once and leave the profile.
    { file: OWN_NODE_FILE, to: SWARM_NODE_ID },
    { secret: OWN_NODE_TOKEN_SECRET, to: SWARM_NODE_ID }
  ]
}
