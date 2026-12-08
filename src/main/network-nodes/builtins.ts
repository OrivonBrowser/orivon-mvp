// The network nodes the main process runs under their own names, each as a row of the registry, the provider that answers for the
// row and Orivon's own connection level for it. A node appends one entry to NETWORK_NODES: the rows, the providers and the
// levels all come from this list.

import type { NewBuiltIn } from '../../integrations/registry-edit.js'
import { failing, WORKING } from '../integrations/own-conditions.js'
import type { OwnConditions } from '../integrations/own-conditions.js'
import type { ConnectionRating } from '../standards/connection-levels.js'
import type { BuiltinEnvironment } from '../standards/builtin-providers/environment.js'
import type { CodeProvider, StandardRouter } from '../standards/standard-router.js'
import { ETHFS_PROVIDER_ID, createEthfsProvider } from './ethfs-node.js'
import { nodeConditions } from './node-conditions.js'
import type { NodeConditions, NodeReport } from './node-conditions.js'

export const ETHFS_NODE_ID = 'builtin:ethfs'

export interface NodeEnvironment extends BuiltinEnvironment {
  /** The browser's own door of the standards router (`StandardRouter.callInternal`): the way a node asks another code. */
  readonly callInternal: StandardRouter['callInternal']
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

const ETHFS: NetworkNode = {
  providerId: ETHFS_PROVIDER_ID,
  // Reads and sends go through the person's Ethereum node and signatures through the wallet, so nothing here opens a connection of its own.
  row: { builtIn: true, id: ETHFS_NODE_ID, type: 'network-node', key: 'ETHFS_0_1', name: 'EthFS', icon: 'ethereum', provides: ['ETHFS_0_1'], uses: [{ code: 'ETH_NET_0_1' }, { code: 'ETH_0_1' }], installedAt: 0 },
  // A file is held against the address that names it; the one step that rests on the node is which address a filename maps to.
  rating: { follows: { code: 'ETH_NET_0_1', group: 'read' } },
  create: ({ report, ...env }) => createEthfsProvider({ ...env, ...(report === undefined ? {} : { report: report(ETHFS_NODE_ID) }) })
}

export const NETWORK_NODES: readonly NetworkNode[] = [ETHFS]

/** Whether `rowId` is the row of a node the main process runs. */
export const isNetworkNodeRow = (rowId: string): boolean => NETWORK_NODES.some((node) => node.row.id === rowId)

/**
 * Takes the condition of the rows of these nodes: a node of the main process works until three calls inside ten minutes found no server (or, for the price
 * node, no Ethereum read) to answer them, and works again once it answers. Returns the removal.
 */
export function registerNodeConditions (conditions: Pick<OwnConditions, 'register'>, record: Pick<NodeConditions, 'failingOf' | 'onChange'> = nodeConditions): () => void {
  return conditions.register({
    matches: (entry) => isNetworkNodeRow(entry.id),
    read: (entry) => {
      const failure = record.failingOf(entry.id)
      return failure === undefined ? WORKING : failing(failure.reason, failure.since, failure.strikes)
    },
    onChange: record.onChange
  })
}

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
