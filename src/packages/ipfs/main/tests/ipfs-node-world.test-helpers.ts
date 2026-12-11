// The IPFS package's node in the place the browser keeps it, for the specs of the verifier: lent to the list of local nodes as the package's door lends it when the standards install, reading the person's choice from the order and the
// rows a spec holds. Import it after the spec's `vi.resetModules()`, so the node joins the list the subsystem the spec imported reads.
import type { LoadRow } from '../../../../protocols/resolution/load-order.js'
import type { SchemeRowSource } from '../../../../protocols/verifier-host/scheme-row-source.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from '../../../../main/verifier/host-config.js'

/** Lends the node, reading the person's node row and gateways row from `order` and `rows` at each ask, and answers the node's module. A second call re-reads the choice from the new `order` and `rows`. */
export async function lendIpfsNodeOver (order: () => readonly LoadRow[], rows: () => readonly SchemeRowSource[]): Promise<typeof import('../node-subsystem.js')> {
  const node = await import('../node-subsystem.js')
  node.configureIpfsNode({ readFromNode: () => ipfsNodeRowUsed(order(), rows()), gatewaysOn: () => ipfsGatewaysOn(order(), rows()) })
  node.lendIpfsNode()
  return node
}
