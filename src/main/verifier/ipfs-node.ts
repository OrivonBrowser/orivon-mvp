// Orivon's IPFS node as the rest of the shell reaches it. The node is an installed integration's page (the IPFS package's `ipfs-node` declaration, added at a
// profile's first start like any integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file starts
// and stops nothing. It reads which installed row answers the node's code and where that row listens (`page-node.ts`), and gives the host that endpoint. IPFS is
// read from the node unless the person chose public gateways; when no node is installed or the person turned it off, the page that asked fails with that reason and
// offers a load through gateways, and Settings shows the same reason.
//
// Publishing is the part still the browser's: the setting readers live here until the publish groups move to the package. The node's way in from the internet is the node page's own: it asks the
// person's router for its port under its `tcp.router` grant, and what the announcer is told of that way is `ipfsRouterWay`.

import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import type { MappingState, PunchFailure } from '../../protocols/ipfs-node/reach.js'
import { askNodeToListen, nodeReachReported, sayNodeHolds, sayPublishYes } from '../announce/node-reach-hook.js'
import { relayOptions } from '../../protocols/ipfs-node/relay.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { nodesRunThroughTunnel } from './node-route.js'
import { createPageNode, declaredNodeOf } from './page-node.js'
import type { PortHolder } from './page-node.js'
import { ethTestSeam } from './test-seam.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'IPFS_0_1'

/** The relay the person set for publishing a site, empty for none. Set once the settings are read; until then there is none, the setting's default. */
let publishRelay: () => string = () => ''

/** Whether the person keeps published sites announced. Set once the settings are read; until then it is on, the setting's default. */
let keepAnnounced: () => boolean = () => true

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the settings are read; until then they are, the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false

/** The registry's rows, which say whether a node is installed, on, and where it listens. Set once the registry exists. */
let rows: () => readonly IntegrationEntry[] = () => []

/** Who listens on a port, read from the broker once it exists. Until it is set the node is ready while it is on. */
let portHolder: ((principal: string, port: number) => PortHolder | undefined) | undefined

/** Whether the node's integration holds a `tcp.router` grant now, read from the broker once it exists: without one the router's port is no way to be reached. Until it is set the grant is taken as held. */
let routerHeld: (principal: string) => boolean = () => true

export function configureIpfsNode (options: { readFromNode: () => boolean, gatewaysOn: () => boolean, entries?: () => readonly IntegrationEntry[], portHolder?: (principal: string, port: number) => PortHolder | undefined, publishRelay?: () => string, keepAnnounced?: () => boolean, routerHeld?: (principal: string) => boolean }): void {
  if (options.portHolder !== undefined) portHolder = options.portHolder
  if (options.routerHeld !== undefined) routerHeld = options.routerHeld
  if (options.publishRelay !== undefined) publishRelay = options.publishRelay
  if (options.keepAnnounced !== undefined) keepAnnounced = options.keepAnnounced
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

/** Where a node's key stands, in fixed words: `kept` is sealed by the secret store, `session` lives for the run, `unused` means the browser holds none. */
export type KeyStorage = 'kept' | 'session' | 'unused'

/**
 * Where the node's keys stand. The node keeps them in its own page under the secret its integration seals (`secrets`), which the browser never sees, so
 * the browser's own account of them says there are none.
 */
export function ipfsNodeKeyStorage (): KeyStorage {
  return 'unused'
}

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

/**
 * What the announcer is told of the node's way in from the internet. The node's page asks the router itself, under the grant the person made for it, and tells the package how that went
 * (`../announce/node-reach-hook.ts`): the announcer reads a way that exists while the installed node is read from and its integration holds the `tcp.router` grant, and the router's answer, the port, how the node
 * was started and whether it was sent back from punching as the page last said them. Before the page has said anything the router is asked of nothing and no port is known. The person's yes is
 * told back to the page, which asks the router for the port only after it.
 */
export const ipfsRouterWay = {
  opens: (): boolean => {
    const node = readFromNode() ? declaredNodeOf(rows(), NODE_CODE) : undefined
    return node !== undefined && (node.principal === undefined || routerHeld(node.principal))
  },
  yes: async (): Promise<void> => { sayPublishYes() },
  reach: {
    mapping: (): MappingState => nodeReachReported()?.mapping ?? { state: 'off' },
    tunnel: nodesRunThroughTunnel,
    settled: (): boolean => nodeReachReported()?.settled ?? true,
    port: (): number | undefined => nodeReachReported()?.port,
    via: (): 'port' | 'punch' | 'none' => nodeReachReported()?.via ?? 'none',
    punchable: (): boolean => nodeReachReported()?.punchable ?? false,
    fellBack: (): PunchFailure | 'none' => nodeReachReported()?.fellBack ?? 'none',
    punchFailed: (cause: PunchFailure): boolean => askNodeToListen(cause)
  }
}

/** Whether the person has set a relay the node can publish through: what a page that asks to announce a site is told is missing when not. */
export function ipfsPublishRelaySet (): boolean {
  return Object.keys(relayOptions(publishRelay())).length > 0
}

/** Holds the node running while something is published from it, or releases it (see `LocalNodeSubsystem.hold`). The page runs the node on its own account, so it holds nothing; it is told whether the node holds something it announces. */
export function holdIpfsNode (on: boolean): void {
  ipfsNode.hold(on)
  sayNodeHolds(on)
}

/** The node as what keeps it running for what it publishes needs it: held, started when need be, and told of when it becomes ready. */
export const ipfsPublishingNode = {
  hold: holdIpfsNode,
  ensure: async () => await ipfsNode.ensure(),
  ready: () => ipfsNode.state().state === 'ready',
  onChange: (listener: () => void) => ipfsNode.onChange(listener)
}

/** Whether the person keeps published sites announced: with it off nothing is announced or renewed. */
export function ipfsKeepAnnounced (): boolean {
  return keepAnnounced()
}

/** The node's trustless-gateway endpoint the IPFS protocol reads from. */
export function ipfsNodeEndpoint (): string {
  return ipfsNode.endpoint()
}
