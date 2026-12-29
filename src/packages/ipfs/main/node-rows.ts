// What the person's order of "Load sites from" says about the IPFS package's two readers, from the rows integrations brought: whether IPFS is read from the node on this computer, and whether
// it may be read through public gateways. The node's controller and the package's door read them (`node-subsystem.ts`, `index.ts`); core reads neither. Plain TypeScript.
import type { LoadRow } from '../../../protocols/resolution/load-order.js'
import type { SchemeRowSource } from '../../../protocols/verifier-host/scheme-row-source.js'
import { IPFS_RECORD } from '../integration/declaration.js'

type RowFacts = Pick<SchemeRowSource, 'row' | 'record' | 'scheme' | 'reachesNode' | 'endpoint' | 'idle'>

/**
 * Whether the row reads the record type in the scheme the record type is addressed in (the scheme of its own name). A protocol that serves another scheme and lists a row of the
 * record type reads it for its own scheme's addresses, so what it reaches says nothing of the integration that serves the record type's own.
 */
const readsOwnScheme = (source: Pick<SchemeRowSource, 'record' | 'scheme'>): boolean => source.scheme === source.record

/**
 * Whether IPFS may be read from the node Orivon runs: the order holds a row that reads IPFS through a node on this computer, and one of them is not Off. `sources` are
 * the rows the integrations brought that say which of them reach a node; only a row of the integration that serves IPFS's own scheme counts, so no other integration's row
 * turns the node on, and a row whose reader is not read now (`idle`) is read by nothing. An order with no such row reads nothing from the node: the integration that brings the row is not in the registry yet (or was removed), and a person's
 * Off for the row it replaces must not be undone by its absence.
 */
export function ipfsNodeRowUsed (rows: readonly LoadRow[], sources: readonly RowFacts[]): boolean {
  const nodeRows = new Set(sources.filter((source) => source.idle !== true && source.record === IPFS_RECORD && readsOwnScheme(source) && source.reachesNode === true).map((source) => source.row))
  return rows.some((row) => nodeRows.has(row.id) && row.mode !== 'off')
}

/**
 * Whether a row that reads IPFS only over the network (public gateways) is On: the person has said yes to reading through them. Counted as `ipfsNodeRowUsed` counts, and a row another
 * integration brought with a server of its own is not one: it reaches that server and no gateway, so it says nothing of reading through public gateways.
 */
export function ipfsGatewaysOn (rows: readonly LoadRow[], sources: readonly RowFacts[]): boolean {
  const networkRows = new Set(sources.filter((source) => source.idle !== true && source.record === IPFS_RECORD && readsOwnScheme(source) && source.reachesNode !== true && source.endpoint !== true).map((source) => source.row))
  return rows.some((row) => networkRows.has(row.id) && row.mode === 'on')
}
