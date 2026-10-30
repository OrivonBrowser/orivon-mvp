// The network nodes the main process ships under their own names, each as a row of the registry, the provider that answers for the
// row and Orivon's own connection level for it. A node appends one entry to NETWORK_NODES: the rows, the providers and the
// levels all come from this list.

import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { THORNODE_ENDPOINT } from '../../payments/clients/thornode.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import type { TunnelKind } from '../route/route-state.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider } from '../standards/standard-router.js'
import { ESPLORA_NODE_NAME, ESPLORA_PROVIDER_ID, createEsploraProvider } from './esplora-node.js'
import { THORNODE_NODE_NAME, THORNODE_PROVIDER_ID, createThornodeProvider } from './thornode-node.js'

export const ESPLORA_NODE_ID = 'builtin:esplora'
export const THORNODE_NODE_ID = 'builtin:thornode'

/** What the main process hands the nodes: how each reaches the network and which tunnel sites it may serve. */
export interface NodeSources {
  /** The fetch of the node named `name`. */
  readonly fetchFor: (name: string) => WebFetch
  readonly mayServeTunnelSite: (tunnel: TunnelKind) => boolean
  /** The Esplora servers, in the order they are asked; a test build names its own. */
  readonly esplora: readonly string[]
  /** The THORNode origin, which a test build replaces; absent, the public one. */
  readonly thornode?: string
}

export interface NodeEnvironment extends BuiltinEnvironment, NodeSources {
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /** Told whether the node of the row `rowId` answered or could not; absent, nothing is recorded. */
  readonly report?: (rowId: string) => { readonly answered: () => void, readonly failed: () => void }
}

interface NetworkNode {
  readonly row: NewBuiltIn
  /** The id of the provider that answers for the row, which its connection level and its page are read under. */
  readonly providerId: string
  readonly rating: Pick<ConnectionRating, 'level'>
  readonly create: (env: NodeEnvironment) => CodeProvider
}

const ESPLORA: NetworkNode = {
  providerId: ESPLORA_PROVIDER_ID,
  row: { builtIn: true, id: ESPLORA_NODE_ID, type: 'network-node', key: 'BTC_NET_0_1', name: 'mempool.space (Bitcoin)', provides: ['BTC_NET_0_1'], installedAt: 0 },
  // A public server answers, and nothing checks what it says.
  rating: { level: 1 },
  create: ({ report, ...env }) => createEsploraProvider({ ...env, fetch: env.fetchFor(ESPLORA_NODE_NAME), endpoints: env.esplora, ...(report === undefined ? {} : { report: report(ESPLORA_NODE_ID) }) })
}

const THORNODE: NetworkNode = {
  providerId: THORNODE_PROVIDER_ID,
  row: { builtIn: true, id: THORNODE_NODE_ID, type: 'network-node', key: 'THORNODE_NET_0_1', name: 'THORNode (ninerealms)', provides: ['THORNODE_NET_0_1'], installedAt: 0 },
  // A public server answers, and nothing checks what it says.
  rating: { level: 1 },
  create: ({ report, ...env }) => createThornodeProvider({ ...env, fetch: env.fetchFor(THORNODE_NODE_NAME), endpoint: env.thornode ?? THORNODE_ENDPOINT, ...(report === undefined ? {} : { report: report(THORNODE_NODE_ID) }) })
}

export const NETWORK_NODES: readonly NetworkNode[] = [ESPLORA, THORNODE]

/** Whether `rowId` is the row of a node the main process runs. */
export const isNetworkNodeRow = (rowId: string): boolean => NETWORK_NODES.some((node) => node.row.id === rowId)

/** The provider that answers for each node's row. */
export const NETWORK_NODE_PROVIDERS: Readonly<Record<string, string>> = Object.fromEntries(NETWORK_NODES.map((node) => [node.row.id, node.providerId]))

/** The rows of the nodes, for the registry's built-ins. */
export const networkNodeRows = (): readonly NewBuiltIn[] => NETWORK_NODES.map((node) => node.row)

export interface MadeNode {
  readonly rowId: string
  readonly provider: CodeProvider
  readonly rating: Pick<ConnectionRating, 'level'>
}

export function createNetworkNodes (env: NodeEnvironment): readonly MadeNode[] {
  return NETWORK_NODES.map((node) => ({ rowId: node.row.id, provider: node.create(env), rating: node.rating }))
}
