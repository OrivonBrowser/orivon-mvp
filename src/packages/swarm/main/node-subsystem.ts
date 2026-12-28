// The Swarm node on this computer, as the browser keeps track of it. The node is an installed integration's page (this package's `swarm-node` declaration, added at a profile's first start like any
// integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file starts and stops nothing. It reads which installed row answers the node's
// code and where that row listens (`main/verifier/page-node.ts`), and lends the node to the list of nodes core follows (`main/verifier/local-nodes.ts`), which asks for it, tells the verifier host of its
// state, and shows where it listens. Swarm is read from the node unless the person switched it off or no installed integration answers; Swarm then stays off with that reason and nothing else changes.
// A test build that serves its names from fixtures runs no node here. Tied to Electron through the main side's other pieces, not through this file.

import { addLocalNode, localNodeInputs } from '../../../main/verifier/local-nodes.js'
import { createPageNode, declaredNodeOf } from '../../../main/verifier/page-node.js'
import { ethTestSeam } from '../../../main/verifier/test-seam.js'
import { SWARM_NODE_IDENTITY } from '../node-protocol/protocol.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'SWARM_0_1'

/** Whether the person lets the node run: the Swarm row of the load order is not Off. Set once the registry exists; until then it is on, the row's default. */
let allowedByPerson: () => boolean = () => true
/** What `allowedByPerson` said when it was last read here. */
let lastAllowed = true

/** Why a Swarm address says Swarm is off, and where the person turns it on. */
export const SWARM_SWITCHED_OFF = 'Swarm is switched off. Switch it on in Integrations under Loading, or from Available networks in the toolbar'

/** What the person reads when no installed integration answers the node's code. */
export const SWARM_NODE_MISSING = "Orivon's Swarm node is not installed. Add it from Integrations"

export const swarmNode = createPageNode({
  node: () => declaredNodeOf(localNodeInputs.entries(), NODE_CODE),
  disabled: () => ethTestSeam() !== undefined ? 'a test build serves Swarm from its own endpoints' : allowedByPerson() ? undefined : SWARM_SWITCHED_OFF,
  missing: SWARM_NODE_MISSING,
  holder: (principal, port) => localNodeInputs.holder(principal, port)
})

/** Says whether the person lets the node run, and reads the node again. */
export function configureSwarmNode (options: { enabled: () => boolean }): void {
  allowedByPerson = options.enabled
  lastAllowed = allowedByPerson()
  swarmNode.refresh()
}

/** Whether the person's choice flipped since it was last read here; the node's controller reads its `disabled` hook again when it did, so a node that must not run is stopped and says why. */
export function swarmChoiceFlipped (): boolean {
  const now = allowedByPerson()
  if (now === lastAllowed) return false
  lastAllowed = now
  swarmNode.reconsider()
  return true
}

/** Gives the node to the list core follows: the verifier host is told of it, the popover shows where it listens, and a flip of the person's choice puts the host to sleep. */
export function lendSwarmNode (): void {
  addLocalNode({ name: SWARM_NODE_IDENTITY.name, node: swarmNode, endpointRow: 'Swarm node, on this computer', endpointName: "Orivon's Swarm node", choiceFlipped: swarmChoiceFlipped, reads: { network: 'Swarm', schemes: ['bzz:'] } })
}
