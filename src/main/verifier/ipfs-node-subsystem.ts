// Orivon's IPFS node on this computer, as the rest of the shell reaches it
// (local-node-subsystem.ts is the shared part). IPFS is read from it unless
// the person chose public gateways; when it cannot run, the page that asked
// fails with the node's reason and offers a load through gateways, and Settings
// shows the same reason.

import { DATABASE_FILE } from '../../protocols/ipfs-node/config.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import { IPFS_NODE_IDENTITY, featureOptions, routingOptions } from '../../protocols/ipfs-node/protocol.js'
import { relayOptions } from '../../protocols/ipfs-node/relay.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import manifest from '../../../resources/ipfs-node/ipfs-node.json'
import { createLocalNodeSubsystem } from './local-node-subsystem.js'
import type { LocalNodeManifest } from './local-node-artifact.js'
import { ethTestSeam } from './test-seam.js'

const MANIFEST: LocalNodeManifest = manifest

/** Whether the person lets the node ask a lookup service. Set once the settings are read; until then it is on, the setting's default. */
let lookupServiceAllowed: () => boolean = () => true

/** The relay the person set for publishing a site, empty for none. Set once the settings are read; until then there is none, the setting's default. */
let publishRelay: () => string = () => ''

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the settings are read; until then they are, the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false

export function configureIpfsNode (options: { lookupService: () => boolean, readFromNode: () => boolean, gatewaysOn: () => boolean, publishRelay?: () => string }): void {
  lookupServiceAllowed = options.lookupService
  if (options.publishRelay !== undefined) publishRelay = options.publishRelay
  readFromNode = options.readFromNode
  gatewaysOn = options.gatewaysOn
}

/** Why the node does not run while its row is Off, and where the person switches it on: the gateways when their row is On, else the table. */
export function ipfsNodeSwitchedOff (gatewaysRowOn: boolean): string {
  return gatewaysRowOn
    ? `IPFS is read from public gateways. Switch to your own IPFS node in ${LOAD_ORDER_PLACE.words}, or from Available networks in the toolbar`
    : `Orivon's IPFS node is Off in ${LOAD_ORDER_PLACE.words}. Switch it on there, or from Available networks in the toolbar`
}

export const ipfsNode = createLocalNodeSubsystem({
  kind: IPFS_NODE_IDENTITY,
  manifest: MANIFEST,
  disabled: () => ethTestSeam() !== undefined ? 'a test build serves IPFS from its own endpoints' : readFromNode() ? undefined : ipfsNodeSwitchedOff(gatewaysOn()),
  standIn: () => ethTestSeam()?.ipfsNode,
  options: () => ({ ...routingOptions(lookupServiceAllowed()), ...featureOptions(MANIFEST.features), ...relayOptions(publishRelay()) }),
  // SQLite's journal and write-ahead log sit beside the database.
  kept: [DATABASE_FILE, `${DATABASE_FILE}-journal`, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`]
})

export function ipfsNodeState (): IpfsNodeState {
  return ipfsNode.state()
}

/** Whether the person has set a relay the node can publish through: what a page that asks to announce a site is told is missing when not. */
export function ipfsPublishRelaySet (): boolean {
  return Object.keys(relayOptions(publishRelay())).length > 0
}

/** The node's trustless-gateway endpoint the IPFS protocol reads from. */
export function ipfsNodeEndpoint (): string {
  return ipfsNode.endpoint()
}
