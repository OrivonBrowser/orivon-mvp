// The Swarm node on this computer, as the rest of the shell reaches it. The node is an installed integration's page (the Swarm package's `swarm-node` declaration,
// added at a profile's first start like any integration): it holds the loopback port its declaration names and runs the node at the first connection, so this file
// starts and stops nothing. It reads which installed row answers the node's code and where that row listens (`page-node.ts`), and gives the host that endpoint. Swarm
// is read from the node unless the person switched it off or no installed integration answers; Swarm then stays off with that reason and nothing else changes. A test build that
// serves Swarm from its own endpoints is read here too.

import type { SwarmNodeState } from '../../protocols/swarm-node/protocol.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { createPageNode, declaredNodeOf } from './page-node.js'
import type { PortHolder } from './page-node.js'
import type { BatchState } from '../../protocols/swarm-node/storage-plan.js'
import { createLocalRpcFetch } from '../../protocols/verifier-host/local-rpc-fetch.js'
import { MAX_UPLOAD_SECONDS } from '../../protocols/swarm-node/upload-clock.js'
import { createNodeKeySeal } from './swarm-node-key.js'
import type { NodeKeySeal, NodeKeySealDeps } from './swarm-node-key.js'
import { ethTestSeam } from './test-seam.js'

/** The code the node answers: the installed row that does is the node. */
const NODE_CODE = 'SWARM_0_1'

/** Whether the person lets the node run: the Swarm row of the load order is not Off. Set once the registry exists; until then it is on, the row's default. */
let allowedByPerson: () => boolean = () => true
/** What `allowedByPerson` said when it was last read here. */
let lastAllowed = true

/** The registry's rows, which say whether a node is installed, on, and where it listens. Set once the registry exists. */
let rows: () => readonly IntegrationEntry[] = () => []

/** Who listens on a port, read from the broker once it exists. Until it is set the node is ready while it is on. */
let portHolder: ((principal: string, port: number) => PortHolder | undefined) | undefined

export function configureSwarmNode (options: { enabled: () => boolean, entries?: () => readonly IntegrationEntry[], portHolder?: (principal: string, port: number) => PortHolder | undefined }): void {
  allowedByPerson = options.enabled
  lastAllowed = allowedByPerson()
  if (options.portHolder !== undefined) portHolder = options.portHolder
  if (options.entries !== undefined) rows = options.entries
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

/** Why a Swarm address says Swarm is off, and where the person turns it on. */
export const SWARM_SWITCHED_OFF = 'Swarm is switched off. Switch it on in Integrations under Loading, or from Available networks in the toolbar'

/** What the person reads when no installed integration answers the node's code. */
export const SWARM_NODE_MISSING = "Orivon's Swarm node is not installed. Add it from Integrations"

/** What seals the node's key password, once the secret store is known: until then a start is handed none, and the node's key lives for that run only. */
let keySeal: NodeKeySeal | undefined

export function configureSwarmNodeKey (options: NodeKeySealDeps): void {
  keySeal = createNodeKeySeal(options)
}

export const swarmNode = createPageNode({
  node: () => declaredNodeOf(rows(), NODE_CODE),
  disabled: () => ethTestSeam() !== undefined ? 'a test build serves Swarm from its own endpoints' : allowedByPerson() ? undefined : SWARM_SWITCHED_OFF,
  missing: SWARM_NODE_MISSING,
  holder: (principal, port) => portHolder?.(principal, port)
})

/** A request to the node's API is held open for as long as the node may take to answer; each call bounds itself with a signal. */
const NODE_IDLE_MS = 330_000
let loopbackFetch: ReturnType<typeof createLocalRpcFetch> | undefined

const STAND_IN: SwarmNodeState = { state: 'ready', peers: 8 }

/** The state of the best batch the node's page last listed, which the page tells when it reads its batches: what a bug report says of the node's storage. */
let leadBatch: BatchState = 'none'

export function setSwarmLeadBatch (state: BatchState): void {
  leadBatch = state
}

/** The node as publishing reaches it: a test build that names a stand-in serves it in the node's place. */
const node = {
  ensure: async (): Promise<SwarmNodeState> => ethTestSeam()?.swarmStorage !== undefined ? STAND_IN : await swarmNode.ensure(),
  state: (): SwarmNodeState => ethTestSeam()?.swarmStorage !== undefined ? STAND_IN : swarmNode.state(),
  endpoint: (): string => ethTestSeam()?.swarmStorage?.node ?? swarmNode.endpoint()
}

/** An upload is answered only once every chunk is taken: the longest the browser lets one run, and a little more, with no word from the node. */
const UPLOAD_IDLE_MS = (MAX_UPLOAD_SECONDS + 60) * 1000
let uploadFetch: ReturnType<typeof createLocalRpcFetch> | undefined

/** What publishing to Swarm needs of the node: when it is ready, where it is, and the two ways to reach it (an ordinary request, and one that waits for an upload). */
export const swarmPublishNode = {
  ...node,
  fetch: async (url: string, init?: RequestInit): Promise<Response> => {
    loopbackFetch ??= createLocalRpcFetch({ idleTimeoutMs: NODE_IDLE_MS })
    return await loopbackFetch(url, init)
  },
  uploadFetch: async (url: string, init?: RequestInit): Promise<Response> => {
    uploadFetch ??= createLocalRpcFetch({ idleTimeoutMs: UPLOAD_IDLE_MS })
    return await uploadFetch(url, init)
  }
}

export function swarmNodeState (): SwarmNodeState {
  return swarmNode.state()
}

/** The Bee API endpoint the Swarm protocol reads from. */
export function swarmNodeEndpoint (): string {
  return swarmNode.endpoint()
}

/** What a bug report says of the node's storage, which this side holds: the state of the best batch the node's page last listed. */
export function swarmBatchReading (): string {
  return leadBatch
}

/** Whether a key an earlier version left in plain hex is still on this computer, unprotected until Orivon can seal it. */
export function swarmPlainKeyLeft (): boolean {
  return keySeal?.plainLeft() ?? false
}
