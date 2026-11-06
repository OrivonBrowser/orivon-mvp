// The Swarm node on this computer, as the rest of the shell reaches it
// (local-node-subsystem.ts is the shared part): which kind it is, and when a
// test build serves Swarm from its own endpoints. Without the node Swarm stays
// off with a reason and nothing else changes.

import { SWARM_NODE_IDENTITY } from '../../protocols/swarm-node/protocol.js'
import type { SwarmNodeState } from '../../protocols/swarm-node/protocol.js'
import manifest from '../../../resources/swarm-node/swarm-node.json'
import { CHAIN_FUNCTIONS, GNOSIS_NET_CODE } from '../../protocols/swarm-node/chain-mapper.js'
import { chainConfigured } from '../../protocols/swarm-node/config.js'
import type { StandardRouter } from '../standards/standard-router.js'
import { createLocalNodeSubsystem } from './local-node-subsystem.js'
import { createNodeBroadcastGate } from './node-broadcast-gate.js'
import { createNodeChainAnswerer } from './node-chain-answerer.js'
import { createNodeKeySeal } from './swarm-node-key.js'
import type { NodeKeySeal, NodeKeySealDeps } from './swarm-node-key.js'
import type { SwarmNodeReading } from '../diagnostics/diagnostics-facts.js'
import type { LocalNodeManifest } from './local-node-artifact.js'
import { ethTestSeam } from './test-seam.js'

const MANIFEST: LocalNodeManifest = manifest

/** Whether the person lets the node run. Set once the settings are read; until then it is on, the setting's default. */
let allowedByPerson: () => boolean = () => true

export function configureSwarmNode (options: { enabled: () => boolean }): void {
  allowedByPerson = options.enabled
}

/** Why a Swarm address says Swarm is off, and where the person turns it on. */
export const SWARM_SWITCHED_OFF = 'Swarm is switched off. Switch it on in Settings under Web3, or from Available networks in the toolbar'

/** The standards' router, once they exist: the node's reads of the chain go through it as the browser's own. */
let routerOf: () => Pick<StandardRouter, 'callInternal'> | undefined = () => undefined

export function configureSwarmNodeChain (options: { router: () => Pick<StandardRouter, 'callInternal'> | undefined }): void {
  routerOf = options.router
}

/** What seals the node's key password, once the secret store is known: until then a start is handed none, and the node's key lives for that run only. */
let keySeal: NodeKeySeal | undefined

export function configureSwarmNodeKey (options: NodeKeySealDeps): void {
  keySeal = createNodeKeySeal(options)
}

/** The gate on every transaction the node broadcasts: it opens for a purchase the person confirmed (swarm-storage.ts) and is shut otherwise. */
export const broadcastGate = createNodeBroadcastGate({ address: () => keySeal?.address() })

const chain = createNodeChainAnswerer({ router: () => routerOf(), code: GNOSIS_NET_CODE, functions: CHAIN_FUNCTIONS, broadcast: broadcastGate })

export const swarmNode = createLocalNodeSubsystem({
  kind: SWARM_NODE_IDENTITY,
  manifest: MANIFEST,
  chain,
  secret: async () => await keySeal?.secret(),
  disabled: () => ethTestSeam() !== undefined ? 'a test build serves Swarm from its own endpoints' : allowedByPerson() ? undefined : SWARM_SWITCHED_OFF
})

/** Whether the person has switched Swarm off; a test build that serves its own endpoints has no switch to honour. */
export function swarmSwitchedOff (): boolean {
  return ethTestSeam() === undefined && !allowedByPerson()
}

export function swarmNodeState (): SwarmNodeState {
  return swarmNode.state()
}

/** The Bee API endpoint the Swarm protocol reads from. */
export function swarmNodeEndpoint (): string {
  return swarmNode.endpoint()
}

/** What a bug report says of the node's chain and key: whether a chain is configured, where the key stands, whether a plain key of an earlier version is still kept, how the node's calls for the chain ended, and how its broadcasts were decided. */
export function swarmNodeReading (): SwarmNodeReading {
  return { chainConfigured: chainConfigured(), key: keySeal?.storage() ?? 'unused', plainLeft: swarmPlainKeyLeft(), chainCalls: chain.counts(), broadcasts: broadcastGate.counts() }
}

/** The node's wallet address, once a start has made its keystore. */
export function swarmNodeAddress (): string | undefined {
  return keySeal?.address()
}

/** Whether a key an earlier version left in plain hex is still on this computer, unprotected until Orivon can seal it. */
export function swarmPlainKeyLeft (): boolean {
  return keySeal?.plainLeft() ?? false
}
