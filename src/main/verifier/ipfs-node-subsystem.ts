// Orivon's IPFS node on this computer, as the rest of the shell reaches it
// (local-node-subsystem.ts is the shared part). IPFS is read from it unless
// the person chose public gateways; when it cannot run, the page that asked
// fails with the node's reason and offers a load through gateways, and Settings
// shows the same reason.

import { DATABASE_FILE, KEY_SECRET, publishRelayOf } from '../../protocols/ipfs-node/config.js'
import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import { IPFS_NODE_IDENTITY, featureOptions, routingOptions } from '../../protocols/ipfs-node/protocol.js'
import { keepAnnouncedOptions, relayOptions } from '../../protocols/ipfs-node/relay.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import type { NodeSecret } from '../../protocols/local-node/protocol.js'
import manifest from '../../../resources/ipfs-node/ipfs-node.json'
import { createLocalNodeSubsystem } from './local-node-subsystem.js'
import type { LocalNodeManifest } from './local-node-artifact.js'
import { createNodeKeySeal } from './swarm-node-key.js'
import type { KeyStorage, NodeKeySeal, NodeKeySealDeps } from './swarm-node-key.js'
import { ethTestSeam } from './test-seam.js'

const MANIFEST: LocalNodeManifest = manifest

/** Whether the person lets the node ask a lookup service. Set once the settings are read; until then it is on, the setting's default. */
let lookupServiceAllowed: () => boolean = () => true

/** The relay the person set for publishing a site, empty for none. Set once the settings are read; until then there is none, the setting's default. */
let publishRelay: () => string = () => ''

/** Whether the person keeps published sites announced. Set once the settings are read; until then it is on, the setting's default. */
let keepAnnounced: () => boolean = () => true

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the settings are read; until then they are, the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false

export function configureIpfsNode (options: { lookupService: () => boolean, readFromNode: () => boolean, gatewaysOn: () => boolean, publishRelay?: () => string, keepAnnounced?: () => boolean }): void {
  lookupServiceAllowed = options.lookupService
  if (options.publishRelay !== undefined) publishRelay = options.publishRelay
  if (options.keepAnnounced !== undefined) keepAnnounced = options.keepAnnounced
  readFromNode = options.readFromNode
  gatewaysOn = options.gatewaysOn
}

/** Why the node does not run while its row is Off, and where the person switches it on: the gateways when their row is On, else the table. */
export function ipfsNodeSwitchedOff (gatewaysRowOn: boolean): string {
  return gatewaysRowOn
    ? `IPFS is read from public gateways. Switch to your own IPFS node in ${LOAD_ORDER_PLACE.words}, or from Available networks in the toolbar`
    : `Orivon's IPFS node is Off in ${LOAD_ORDER_PLACE.words}. Switch it on there, or from Available networks in the toolbar`
}

/** The vault's name for the secret that seals the node's keys. */
export const IPFS_KEY_ID = 'ipfs-node-keys'

/** What seals the node's keys, once the secret store is known: until then a start is handed none, and a publishing node keeps its keys in memory for that run. */
let keySeal: NodeKeySeal | undefined

/**
 * The secret store for the node's keys. The node has no plain password file to move, and it alone can see whether a plain key of an earlier
 * version is still in its cache (`GET /orivon/publishing`), so the seal claims neither.
 */
export function configureIpfsNodeKey (options: Pick<NodeKeySealDeps, 'vault' | 'dataDir' | 'note'>): void {
  keySeal = createNodeKeySeal({ ...options, id: IPFS_KEY_ID, plainFile: null, shape: KEY_SECRET, plainLeft: () => false, name: 'ipfs-node' })
}

/** Where the node's keys stand: sealed by the secret store, living for the run, or not asked for yet. */
export function ipfsNodeKeyStorage (): KeyStorage {
  return keySeal?.storage() ?? 'unused'
}

/**
 * The secret for a start with these options: only a start that publishes has keys to seal, so the secret store is asked for no other (a
 * person who never publishes is never prompted by the keyring for a node that holds no key). The same function decides it as decides
 * the node's `--publish`, so the two cannot disagree.
 */
export async function ipfsNodeSecret (options: Readonly<Record<string, string>>): Promise<NodeSecret | undefined> {
  return publishRelayOf(options) === undefined ? undefined : await keySeal?.secret()
}

const startOptions = (): Readonly<Record<string, string>> => ({ ...routingOptions(lookupServiceAllowed()), ...featureOptions(MANIFEST.features), ...relayOptions(publishRelay()), ...keepAnnouncedOptions(keepAnnounced()) })

/**
 * The cache: SQLite's journal and write-ahead log sit beside the database. The keys file (`keys.db` with its journal and lock) is not here on
 * purpose: a site's lasting address is not cache, and clearing cached data must leave it.
 */
export const IPFS_NODE_KEPT = [DATABASE_FILE, `${DATABASE_FILE}-journal`, `${DATABASE_FILE}-wal`, `${DATABASE_FILE}-shm`] as const

export const ipfsNode = createLocalNodeSubsystem({
  kind: IPFS_NODE_IDENTITY,
  manifest: MANIFEST,
  disabled: () => ethTestSeam() !== undefined ? 'a test build serves IPFS from its own endpoints' : readFromNode() ? undefined : ipfsNodeSwitchedOff(gatewaysOn()),
  standIn: () => ethTestSeam()?.ipfsNode,
  options: startOptions,
  secret: async () => await ipfsNodeSecret(startOptions()),
  kept: IPFS_NODE_KEPT
})

export function ipfsNodeState (): IpfsNodeState {
  return ipfsNode.state()
}

/** Whether the person has set a relay the node can publish through: what a page that asks to announce a site is told is missing when not. */
export function ipfsPublishRelaySet (): boolean {
  return Object.keys(relayOptions(publishRelay())).length > 0
}

/** Holds the node running while something is published from it, or releases it (see `LocalNodeController.hold`). Starts nothing. */
export function holdIpfsNode (on: boolean): void {
  ipfsNode.hold(on)
}

/** The node as what keeps it running for what it publishes needs it: held, started when need be, and told of when it becomes ready. */
export const ipfsPublishingNode = {
  hold: holdIpfsNode,
  ensure: async () => await ipfsNode.ensure(),
  ready: () => ipfsNode.state().state === 'ready',
  onChange: (listener: () => void) => ipfsNode.onChange(listener)
}

/** Whether the person keeps published sites announced: with it off the node is started without publishing, and nothing is announced or renewed. */
export function ipfsKeepAnnounced (): boolean {
  return keepAnnounced()
}

/** The node's trustless-gateway endpoint the IPFS protocol reads from. */
export function ipfsNodeEndpoint (): string {
  return ipfsNode.endpoint()
}
