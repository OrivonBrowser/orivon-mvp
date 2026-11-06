// The network nodes the main process ships under their own names, each as a row of the registry, the provider that answers for the
// row and Orivon's own connection level for it. A node appends one entry to NETWORK_NODES: the rows, the providers and the
// levels all come from this list.

import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { BOLTZ_ENDPOINT } from '../../payments/clients/boltz.js'
import { THORNODE_OPERATORS } from '../../payments/clients/thornode-operators.js'
import type { ThornodeOperator } from '../../payments/clients/thornode-operators.js'
import type { WebFetch } from '../../protocols/gateways/allowlisted-fetch.js'
import type { TunnelKind } from '../route/route-state.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider } from '../standards/standard-router.js'
import { BOLTZ_NODE_NAME, BOLTZ_PROVIDER_ID, createBoltzProvider } from './boltz-node.js'
import { ETHFS_PROVIDER_ID, createEthfsProvider } from './ethfs-node.js'
import { ESPLORA_NODE_NAME, ESPLORA_PROVIDER_ID, createEsploraProvider } from './esplora-node.js'
import { THORNODE_NODE_NAME, THORNODE_PROVIDER_ID, createThornodeProvider } from './thornode-node.js'
import type { NodeReport } from './node-conditions.js'
import { PRICE_PROVIDER_ID, createPriceProvider } from './price-node.js'
import type { PriceNodeDeps } from './price-node.js'

export const ESPLORA_NODE_ID = 'builtin:esplora'
export const THORNODE_NODE_ID = 'builtin:thornode'
export const BOLTZ_NODE_ID = 'builtin:boltz'
export const PRICE_NODE_ID = 'builtin:chainlink-prices'
export const ETHFS_NODE_ID = 'builtin:ethfs'

/** What the main process hands the nodes: how each reaches the network and which tunnel sites it may serve. */
export interface NodeSources {
  /** The fetch of the node named `name`. */
  readonly fetchFor: (name: string) => WebFetch
  readonly mayServeTunnelSite: (tunnel: TunnelKind) => boolean
  /** The Esplora servers, in the order they are asked; a test build names its own. */
  readonly esplora: readonly string[]
  /** The THORNode operators, which a test build replaces; absent, the public ones. */
  readonly thornode?: readonly ThornodeOperator[]
  /** The Boltz origin, which a test build replaces; absent, the public one. */
  readonly boltz?: string
}

export interface NodeEnvironment extends BuiltinEnvironment, NodeSources, Pick<PriceNodeDeps, 'callInternal'> {
  readonly siteTunnel: (origin: string) => TunnelKind | undefined
  /** Told whether the node of the row `rowId` answered or could not, and whether its operators agreed; absent, nothing is recorded. */
  readonly report?: (rowId: string) => NodeReport
}

/** A node's connection level is Orivon's own, or the one of whichever provider answers `code`'s `group` now, for a node that works through it. */
export type NodeRating = Pick<ConnectionRating, 'level'> | { readonly follows: { readonly code: string, readonly group: string } }

interface NetworkNode {
  readonly row: NewBuiltIn
  /** The id of the provider that answers for the row, which its connection level and its page are read under. */
  readonly providerId: string
  readonly rating: NodeRating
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
  row: { builtIn: true, id: THORNODE_NODE_ID, type: 'network-node', key: 'THORNODE_NET_0_1', name: 'THORNode (Nine Realms, Liquify)', provides: ['THORNODE_NET_0_1'], installedAt: 0 },
  // Public servers answer. The vaults are the one answer cross-checked, between two operators; a quote and a deposit's status are checked by the facilitator.
  rating: { level: 1 },
  create: ({ report, ...env }) => createThornodeProvider({ ...env, fetch: env.fetchFor(THORNODE_NODE_NAME), operators: env.thornode ?? THORNODE_OPERATORS, ...(report === undefined ? {} : { report: report(THORNODE_NODE_ID) }) })
}

const BOLTZ: NetworkNode = {
  providerId: BOLTZ_PROVIDER_ID,
  row: { builtIn: true, id: BOLTZ_NODE_ID, type: 'network-node', key: 'BOLTZ_NET_0_1', name: 'Boltz (api.boltz.exchange)', provides: ['BOLTZ_NET_0_1'], installedAt: 0 },
  // A public server answers, and nothing checks what it says.
  rating: { level: 1 },
  create: ({ report, ...env }) => createBoltzProvider({ ...env, fetch: env.fetchFor(BOLTZ_NODE_NAME), endpoint: env.boltz ?? BOLTZ_ENDPOINT, ...(report === undefined ? {} : { report: report(BOLTZ_NODE_ID) }) })
}

const PRICES: NetworkNode = {
  providerId: PRICE_PROVIDER_ID,
  // One row, listed with the Ether price: it answers the Bitcoin price too, and takes the Ethereum node's read for both.
  row: { builtIn: true, id: PRICE_NODE_ID, type: 'network-node', key: 'ETH_PRICE_0_1', name: 'Chainlink prices', provides: ['ETH_PRICE_0_1', 'BTC_PRICE_0_1'], uses: [{ code: 'ETH_NET_0_1_READONLY' }], note: 'through your Ethereum node', installedAt: 0 },
  // The feeds are on the chain, read through the person's Ethereum node, so the price is as well connected as the node that answered.
  rating: { follows: { code: 'ETH_NET_0_1', group: 'read' } },
  create: ({ report, ...env }) => createPriceProvider({ ...env, ...(report === undefined ? {} : { report: report(PRICE_NODE_ID) }) })
}

const ETHFS: NetworkNode = {
  providerId: ETHFS_PROVIDER_ID,
  // Reads and sends go through the person's Ethereum node and signatures through the wallet, so nothing here opens a connection of its own.
  row: { builtIn: true, id: ETHFS_NODE_ID, type: 'network-node', key: 'ETHFS_0_1', name: 'EthFS', provides: ['ETHFS_0_1'], uses: [{ code: 'ETH_NET_0_1' }, { code: 'ETH_0_1' }], note: 'through your Ethereum node', installedAt: 0 },
  // A file is held against the address that names it; the one step that rests on the node is which address a filename maps to.
  rating: { follows: { code: 'ETH_NET_0_1', group: 'read' } },
  create: ({ report, ...env }) => createEthfsProvider({ ...env, ...(report === undefined ? {} : { report: report(ETHFS_NODE_ID) }) })
}

export const NETWORK_NODES: readonly NetworkNode[] = [ESPLORA, PRICES, THORNODE, BOLTZ, ETHFS]

/** Whether `rowId` is the row of a node the main process runs. */
export const isNetworkNodeRow = (rowId: string): boolean => NETWORK_NODES.some((node) => node.row.id === rowId)

/** The provider that answers for each node's row. */
export const NETWORK_NODE_PROVIDERS: Readonly<Record<string, string>> = Object.fromEntries(NETWORK_NODES.map((node) => [node.row.id, node.providerId]))

/** The rows of the nodes, for the registry's built-ins. */
export const networkNodeRows = (): readonly NewBuiltIn[] => NETWORK_NODES.map((node) => node.row)

export interface MadeNode {
  readonly rowId: string
  readonly provider: CodeProvider
  readonly rating: NodeRating
}

export function createNetworkNodes (env: NodeEnvironment): readonly MadeNode[] {
  return NETWORK_NODES.map((node) => ({ rowId: node.row.id, provider: node.create(env), rating: node.rating }))
}
