// The IPFS node on this computer, as the browser keeps track of it. The node is an installed integration's page (this package's `ipfs-node` declaration, added at a profile's first start like any
// integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file starts and stops nothing. It reads which installed row answers the node's
// code and where that row listens (`main/verifier/page-node.ts`), and lends the node to the list of nodes core follows (`main/verifier/local-nodes.ts`), which asks for it, tells the verifier host of its
// state, and shows where it listens. IPFS is read from the node unless the person chose public gateways; with no node installed or the node's row Off, the page that asked fails with that reason and offers
// a load through gateways, and Settings shows the same reason.
// The node's way in from the internet is the node page's own: it asks the person's router for its port under its `tcp.router` grant, and the report of it is this package's section.
// A test build that serves its content from fixtures runs no node here, or reads the one it names. Tied to Electron through the main side's other pieces, not through this file.

import { addLocalNode, localNodeInputs } from '../../../main/verifier/local-nodes.js'
import { createPageNode, declaredNodeOf } from '../../../main/verifier/page-node.js'
import { ethTestSeam } from '../../../main/verifier/test-seam.js'
import { IPFS_NODE_IDENTITY } from '../node/protocol.js'
import { loadRowEntryId } from '../../../integrations/load-rows.js'
import { IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW } from '../integration/declaration.js'
import { LOAD_ORDER_PLACE } from '../../../protocols/resolution/load-order.js'
import { ipfsNodeStandIn } from './test-seam.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'IPFS_0_1'

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the registry exists; until then they are the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false
/** What `readFromNode` said when it was last read here. */
let lastUsed = true

/** Why the node is not used while its row is Off, and where the person switches it on: the gateways when their row is On, else the table. */
export function ipfsNodeSwitchedOff (gatewaysRowOn: boolean): string {
  return gatewaysRowOn
    ? `IPFS is read from public gateways. Switch to your own IPFS node in ${LOAD_ORDER_PLACE.words}, or from Available networks in the toolbar`
    : `Orivon's IPFS node is Off in ${LOAD_ORDER_PLACE.words}. Switch it on there, or from Available networks in the toolbar`
}

/** What the person reads when no installed integration answers the node's code. */
export const IPFS_NODE_MISSING = "Orivon's IPFS node is not installed. Add it from Integrations, or read IPFS through public gateways"

export const ipfsNode = createPageNode({
  node: () => declaredNodeOf(localNodeInputs.entries(), NODE_CODE),
  disabled: () => ethTestSeam() !== undefined && ipfsNodeStandIn() === undefined ? 'a test build serves IPFS from its own endpoints' : readFromNode() ? undefined : ipfsNodeSwitchedOff(gatewaysOn()),
  missing: IPFS_NODE_MISSING,
  standIn: ipfsNodeStandIn,
  holder: (principal, port) => localNodeInputs.holder(principal, port)
})

/** Says whether the person reads IPFS from the node (its row of the load order is not Off) and whether the gateways row is On, and reads the node again. */
export function configureIpfsNode (options: { readFromNode: () => boolean, gatewaysOn: () => boolean }): void {
  readFromNode = options.readFromNode
  gatewaysOn = options.gatewaysOn
  lastUsed = readFromNode()
  ipfsNode.refresh()
}

/**
 * Whether the person's choice flipped since it was last read here; the node's controller reads its `disabled` hook again when it did, so a node that must not run is stopped and says why. While the node's row is Off
 * the node is read again at every change of the order too: its reason names the gateways row when that row is On, so a change of that row draws it again.
 */
export function ipfsChoiceFlipped (): boolean {
  const now = readFromNode()
  const flipped = now !== lastUsed
  lastUsed = now
  if (flipped || !now) ipfsNode.reconsider()
  return flipped
}

/** Gives the node to the list core follows: the verifier host is told of it, a site's evidence names its endpoint, and a flip of the person's choice puts the host to sleep. */
export function lendIpfsNode (origin: string): void {
  addLocalNode({ name: IPFS_NODE_IDENTITY.name, row: loadRowEntryId(origin, IPFS_DECLARATION_ID, IPFS_RECORD, NODE_ROW), node: ipfsNode, endpointName: "Orivon's IPFS node", choiceFlipped: ipfsChoiceFlipped, reads: { network: 'IPFS', schemes: ['ipfs:', 'ipns:'] } })
}
