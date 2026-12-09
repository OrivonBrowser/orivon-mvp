// The door a spec uses to put a node of its own behind a loopback port: one listed packet whose page holds the port its declaration lists in `tcp.listen.local`, and relays each connection to a
// stand-in server the spec runs on another port. What the install grants it, what the gate does to a page that asks for its port, and what the broker does to a page that asks for it through
// `orivon.net` are all read from that one node, so a spec that holds the browser's rule for any node's port reads nothing of what the node stands for. The page carries no reader and no
// package beside it; the packet and its probes are `test/apps/integrations/node-pages/README.md`.
import { FIXTURE_NODE_PORT, listFixtureIpfsNode } from './ipfs-port-listing.js'
import type { Listing } from './preinstalled-support.js'

export { FIXTURE_NODE, FIXTURE_NODE_PORT, connectAsPage, freeLoopbackPort, grantLoopbackReach, probeFixtureGrants } from './ipfs-port-listing.js'
export type { Attempt } from './ipfs-port-listing.js'

/**
 * The listing a launch is given: the fixture node and no other packet or site, its page holding `port`. `standIn` is the loopback port of a server that is already listening, which the page relays
 * each connection to and which its declaration lists in `tcp.connect`; `hold: false` declares the port and never takes it, so nothing listens there.
 */
export async function listFixtureNode (port: number = FIXTURE_NODE_PORT, options: { readonly standIn?: number, readonly hold?: boolean } = {}): Promise<Listing> {
  return await listFixtureIpfsNode(port, options)
}
