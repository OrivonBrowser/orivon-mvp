// Orivon's IPFS node as the rest of the shell reaches it. The node is an installed integration's page (the IPFS package's `ipfs-node` declaration, added at a
// profile's first start like any integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file starts
// and stops nothing. It reads which installed row answers the node's code and where that row listens (`page-node.ts`), and gives the host that endpoint. IPFS is
// read from the node unless the person chose public gateways; when no node is installed or the person turned it off, the page that asked fails with that reason and
// offers a load through gateways, and Settings shows the same reason.
//
// Publishing is the part still the browser's: the setting readers and the router's port (`publish-port.ts`) live here until the publish groups move to the package.
// The node the page runs is not given a relay, a published port or a punch port, so a site that asks to announce a folder meets a node that does not publish.

import { LOAD_ORDER_PLACE } from '../../protocols/resolution/load-order.js'
import type { IpfsNodeState } from '../../protocols/ipfs-node/protocol.js'
import { SETTLE_MS } from '../../protocols/ipfs-node/reach.js'
import type { MappingState } from '../../protocols/ipfs-node/reach.js'
import { relayOptions } from '../../protocols/ipfs-node/relay.js'
import manifest from '../../../resources/ipfs-node/ipfs-node.json'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { createPortMapper } from '../network/port-mapper.js'
import type { PortMapper } from '../network/port-mapper.js'
import { nodesRunThroughTunnel } from './node-route.js'
import { createPageNode, declaredNodeOf } from './page-node.js'
import type { PortHolder } from './page-node.js'
import { createPublishPort } from './publish-port.js'
import { portStoreIn } from './publish-port-store.js'
import type { PortStore } from './publish-port.js'
import { bindsNow } from './loopback-port.js'
import { createPunchPort } from './punch-port.js'
import type { KeyStorage } from './swarm-node-key.js'
import { ethTestSeam } from './test-seam.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'IPFS_0_1'

/** The relay the person set for publishing a site, empty for none. Set once the settings are read; until then there is none, the setting's default. */
let publishRelay: () => string = () => ''

/** Whether the person keeps published sites announced. Set once the settings are read; until then it is on, the setting's default. */
let keepAnnounced: () => boolean = () => true

/** Whether the person has the names pages read kept findable through the node. Set once the settings are read; until then it is on, the setting's default. */
let keepReadNames: () => boolean = () => true

/** Whether the person lets the router be asked to forward a port for a published site. Set once the settings are read; until then it is on, the setting's default. */
let openPort: () => boolean = () => true

/** Whether the person's IPFS node row is not Off, and whether the gateways row is On. Set once the settings are read; until then they are, the defaults. */
let readFromNode: () => boolean = () => true
let gatewaysOn: () => boolean = () => false

/** The registry's rows, which say whether a node is installed, on, and where it listens. Set once the registry exists. */
let rows: () => readonly IntegrationEntry[] = () => []

/** Who listens on a port, read from the broker once it exists. Until it is set the node is ready while it is on. */
let portHolder: ((principal: string, port: number) => PortHolder | undefined) | undefined

export function configureIpfsNode (options: { readFromNode: () => boolean, gatewaysOn: () => boolean, entries?: () => readonly IntegrationEntry[], portHolder?: (principal: string, port: number) => PortHolder | undefined, publishRelay?: () => string, keepAnnounced?: () => boolean, keepReadNames?: () => boolean, openPort?: () => boolean }): void {
  if (options.portHolder !== undefined) portHolder = options.portHolder
  if (options.publishRelay !== undefined) publishRelay = options.publishRelay
  if (options.keepAnnounced !== undefined) keepAnnounced = options.keepAnnounced
  if (options.keepReadNames !== undefined) keepReadNames = options.keepReadNames
  if (options.openPort !== undefined) openPort = options.openPort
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

/**
 * Where the node's keys stand. The node keeps them in its own page under the secret its integration seals (`secrets`), which the browser never sees, so
 * the browser's own account of them says there are none.
 */
export function ipfsNodeKeyStorage (): KeyStorage {
  return 'unused'
}

/** Where the port chosen for this profile is kept; none in a private session. Set once the profile is known. */
let portStore: PortStore | undefined

/** Takes the profile folder the chosen port is kept in, unless the session is private. */
export function configureIpfsPublishPort (options: { folder: string | undefined }): void {
  portStore = options.folder === undefined ? undefined : portStoreIn(options.folder)
}

/** A test build asks no router: the mapping is what the suite says, and the port it is for is the one asked. */
function standInMapper (): PortMapper {
  let current: MappingState = { state: 'off' }
  const listeners = new Set<() => void>()
  const set = (state: MappingState): void => { current = state; for (const listener of [...listeners]) listener() }
  return {
    open: async (port) => {
      // The answer comes after the ask has returned, as a router's does: a listener that acts on it must find the start that asked already recorded.
      set({ state: 'searching' })
      await Promise.resolve()
      const said = ethTestSeam()?.ipfsNode?.mapping ?? 'none'
      set(said === 'mapped' ? { state: 'mapped', port } : { state: said })
      return current
    },
    close: async () => { set({ state: 'off' }) },
    state: () => current,
    onChange: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } }
  }
}

let routerMapper: PortMapper | undefined
const mapper = (): PortMapper => (routerMapper ??= ethTestSeam() !== undefined ? standInMapper() : createPortMapper({ tunnel: nodesRunThroughTunnel }))

/**
 * Opens the port the node publishes through, once the person has said yes (`publish-port.ts`). The node is assigned below, so this reads it when
 * asked and not before.
 */
export const publishPort = createPublishPort({
  openPort: () => openPort(),
  announcing: () => keepAnnounced(),
  held: () => ipfsNode.held(),
  mapper: { open: async (port) => await mapper().open(port), close: async () => { await mapper().close() }, state: () => mapper().state(), onChange: (listener) => mapper().onChange(listener) },
  node: { restart: async () => await ipfsNode.restart(), ensure: async () => await ipfsNode.ensure(), recycle: () => { ipfsNode.recycle() }, state: () => ipfsNode.state() },
  store: { read: () => portStore?.read(), write: (port) => { portStore?.write(port) } },
  punch: createPunchPort({ binds: bindsNow }),
  canPunch: () => (manifest as { features?: readonly string[] }).features?.includes('punch') === true,
  tunnel: nodesRunThroughTunnel,
  settleMs: () => ethTestSeam()?.ipfsNode?.settleMs ?? SETTLE_MS,
  log: (line) => { console.log(line) }
})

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

/** Whether the router may be asked for a port, as the person's switch says. */
export function ipfsOpenPort (): boolean {
  return openPort()
}

/** Whether the person has set a relay the node can publish through: what a page that asks to announce a site is told is missing when not. */
export function ipfsPublishRelaySet (): boolean {
  return Object.keys(relayOptions(publishRelay())).length > 0
}

/** Holds the node running while something is published from it, or releases it (see `LocalNodeController.hold`). The page runs the node on its own account, so it holds nothing. */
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

/** Whether the person keeps published sites announced: with it off nothing is announced or renewed. */
export function ipfsKeepAnnounced (): boolean {
  return keepAnnounced()
}

/** Whether the names pages read are kept findable through the node. */
export function ipfsKeepReadNames (): boolean {
  return keepReadNames()
}

/** The node's trustless-gateway endpoint the IPFS protocol reads from. */
export function ipfsNodeEndpoint (): string {
  return ipfsNode.endpoint()
}
