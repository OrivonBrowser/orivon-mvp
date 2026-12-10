// Orivon's IPFS node as the rest of the shell reaches it. The node is an installed integration's page (the IPFS package's `ipfs-node` declaration, added at a
// profile's first start like any integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file starts
// and stops nothing. It reads which installed row answers the node's code and where that row listens (`page-node.ts`), and gives the host that endpoint. IPFS is
// read from the node unless the person chose public gateways; when no node is installed or the person turned it off, the page that asked fails with that reason and
// offers a load through gateways, and Settings shows the same reason.
//
// The node's way in from the internet is the node page's own: it asks the person's router for its port under its `tcp.router` grant, and the report of it is the IPFS package's section.

import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { createPageNode, declaredNodeOf } from './page-node.js'
import type { PortHolder } from './page-node.js'
import { ethTestSeam } from './test-seam.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'IPFS_0_1'

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the settings are read; until then they are, the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false

/** The registry's rows, which say whether a node is installed, on, and where it listens. Set once the registry exists. */
let rows: () => readonly IntegrationEntry[] = () => []

/** Who listens on a port, read from the broker once it exists. Until it is set the node is ready while it is on. */
let portHolder: ((principal: string, port: number) => PortHolder | undefined) | undefined

export function configureIpfsNode (options: { readFromNode: () => boolean, gatewaysOn: () => boolean, entries?: () => readonly IntegrationEntry[], portHolder?: (principal: string, port: number) => PortHolder | undefined }): void {
  if (options.portHolder !== undefined) portHolder = options.portHolder
  if (options.entries !== undefined) rows = options.entries
  readFromNode = options.readFromNode
  gatewaysOn = options.gatewaysOn
  ipfsNode.refresh()
}

/** Why the node is not used while its row is Off, and where the person switches it on: the gateways when their row is On, else the table. */
export function ipfsNodeSwitchedOff (gatewaysRowOn: boolean): string {
  return gatewaysRowOn
    ? `IPFS is read from public gateways. Switch to your own IPFS node in ${LOAD_ORDER_PLACE.words}, or from Available networks in the toolbar`
    : `Orivon's IPFS node is Off in ${LOAD_ORDER_PLACE.words}. Switch it on there, or from Available networks in the toolbar`
}

/** What the person reads when no installed integration answers the node's code. */
export const IPFS_NODE_MISSING = "Orivon's IPFS node is not installed. Add it from Integrations, or read IPFS through public gateways"

export const ipfsNode = createPageNode({
  node: () => declaredNodeOf(rows(), NODE_CODE),
  disabled: () => ethTestSeam() !== undefined && ethTestSeam()?.ipfsNode === undefined ? 'a test build serves IPFS from its own endpoints' : readFromNode() ? undefined : ipfsNodeSwitchedOff(gatewaysOn()),
  missing: IPFS_NODE_MISSING,
  standIn: () => ethTestSeam()?.ipfsNode,
  holder: (principal, port) => portHolder?.(principal, port)
})

export function ipfsNodeState (): IpfsNodeState {
  return ipfsNode.state()
}

/** The node's trustless-gateway endpoint the IPFS protocol reads from. */
export function ipfsNodeEndpoint (): string {
  return ipfsNode.endpoint()
}
