// What the shell says about Orivon's IPFS node, on top of what every local
// node says (../local-node/protocol.ts), and the one choice the person makes
// about it.

import type { NodeIdentity } from '../local-node/kind.js'
import type { LocalNodeState } from '../local-node/protocol.js'

export const IPFS_NODE_IDENTITY: NodeIdentity = { name: 'ipfs-node', noun: 'IPFS node' }

/** What main tells the verifier host about the node (the wiring phase carries it over the host's own port). */
export type IpfsNodeState = LocalNodeState

/** What the verifier host tells the person when an IPFS mount waits on the node and it does not come. */
export const IPFS_NODE_WORDS = { content: 'IPFS content', starting: "Orivon's IPFS node is still starting. Try again in a moment." } as const

/**
 * How the node finds who holds a block. `auto` asks its lookup services and the IPFS network at the same time and
 * uses the first answer; `light-dht` asks the network only, so no lookup service learns what is looked up.
 */
export type RoutingMode = 'auto' | 'light-dht'

export const ROUTING_OPTION = 'routingMode'

/** The request header carrying the key of the partition a read is made for: the node keeps its blocks under it. */
export const PARTITION_HEADER = 'x-orivon-partition'

/** The request header carrying the scope a site's IPNS keys are kept under: it does not change when cached data is cleared, which the partition's key does. */
export const KEYS_HEADER = 'x-orivon-keys'

/** The node's options for the person's choice of whether a lookup service may be asked. */
export function routingOptions (lookupService: boolean): Readonly<Record<string, string>> {
  return { [ROUTING_OPTION]: lookupService ? 'auto' : 'light-dht' }
}

/** The option that carries the port a publishing node listens on and the router forwards: main sets it only while publishing is on and the node follows no tunnel. */
export const PUBLISH_PORT_OPTION = 'publishPort'

/** The node's option for the port it listens on, or none when there is no port. */
export function publishPortOptions (port: number | undefined): Readonly<Record<string, string>> {
  return port === undefined ? {} : { [PUBLISH_PORT_OPTION]: String(port) }
}

/**
 * The option that carries the port a publishing node may dial from, to meet a peer that dials it back (hole punching): main chooses it for a publishing
 * session and sets it while the port above is set. A node that is started to punch is given it as `--punch-port`; a page's net names no source port, so a dial
 * leaves from a port the system picks whatever the node is told.
 */
export const PUNCH_PORT_OPTION = 'punchPort'

/** The node's option for the port it may dial from, or none when there is no port. */
export function punchPortOptions (port: number | undefined): Readonly<Record<string, string>> {
  return port === undefined ? {} : { [PUNCH_PORT_OPTION]: String(port) }
}

/**
 * The option that says the router mapped no port, so a node that can punch is started to punch a hole, from the port above, in place of listening on the
 * port before it. Main sets it only when the router answered that it mapped none; a start whose answer is not in, or whose port is mapped, listens.
 */
export const PUBLISH_PUNCH_OPTION = 'publishPunch'

/** The node's option for a start that punches, or none for one that listens. */
export function punchModeOptions (unmapped: boolean): Readonly<Record<string, string>> {
  return unmapped ? { [PUBLISH_PUNCH_OPTION]: '1' } : {}
}

export const FEATURES_OPTION = 'features'

/** What the pinned node can do beyond reading, as the manifest declares it (`add`, `pin`); the arguments only name what a node has. None when the manifest names none. */
export function featureOptions (features: readonly string[] | undefined): Readonly<Record<string, string>> {
  return features === undefined || features.length === 0 ? {} : { [FEATURES_OPTION]: features.join(',') }
}
