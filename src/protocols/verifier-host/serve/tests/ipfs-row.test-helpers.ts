// The rows a serve spec registers its stub gatherers under. The IPFS package's node and gateways rows are rows an installed integration brought (their ids are in
// `ipfs-rows.test-helpers.ts`), so a source under one carries `installed`, and a table reads them only when its order holds them. A spec that is not about those rows
// builds its sources with `rowOf` and its tables with `sitesOf`, and names a row by `NODE_ROW_ID` or `GATEWAYS_ROW_ID`. Both packages' readers hash every block of the content themselves, as their
// declarations say (`checksIdentity`), so a stub source a spec registers here reports the identity `cid:<cid>` and the walk takes it as the check of its bytes.

import type { ProtocolRegistry } from '../../../registry.js'
import type { DataGatherer } from '../../../resolution/providers.js'
import type { InstalledRow, LoadRow } from '../../../resolution/load-order.js'
import { DEFAULT_WITH_IPFS, NODE_ROW_ID, asHashingIpfsRow } from '../../../../packages/ipfs/integration/tests/ipfs-rows.test-helpers.js'
import { Sites } from '../sites.js'

/** A source of `gatherer` under `row`: the IPFS node row unless another is named, with the installed row's words when the row is one of the IPFS package's, and the package's word that its reader hashes every block. */
export const rowOf = (gatherer: DataGatherer, row: string = NODE_ROW_ID): { row: string, gatherer: DataGatherer, installed?: InstalledRow } => ({ row, gatherer, ...asHashingIpfsRow(row) })

/** The row of the Swarm package: an installed-style row, which a profile that holds it has On after the IPFS node. */
export const SWARM_ROW = 'https://swarm.orivon.eth#swarm@bzz'
export const swarmRowOf = (gatherer: DataGatherer): { row: string, gatherer: DataGatherer, installed: { type: 'bzz', name: string, checksIdentity: true } } => ({ row: SWARM_ROW, gatherer, installed: { type: 'bzz', name: 'Swarm node', checksIdentity: true } })

/** The order a profile starts with once both packages are installed: the IPFS rows of `DEFAULT_WITH_IPFS`, and the Swarm row On after the node. */
export const WITH_SWARM: readonly LoadRow[] = DEFAULT_WITH_IPFS.flatMap((row) => row.id === NODE_ROW_ID ? [row, { id: SWARM_ROW, mode: 'on' as const }] : [row])

type SitesArguments = ConstructorParameters<typeof Sites>
/** Where `Sites` takes the order its walks read: the seventh argument. */
const ORDER_AT = 6

/** `new Sites(registry, ...rest)` whose order, when `rest` names none, is the one a profile with the IPFS package has: its node On and its gateways asking. */
export function sitesOf (registry: ProtocolRegistry, ...rest: SitesArguments extends [unknown, ...infer Rest] ? Rest : never): Sites {
  const args: unknown[] = [registry, ...rest]
  while (args.length <= ORDER_AT) args.push(undefined)
  args[ORDER_AT] ??= DEFAULT_WITH_IPFS
  return new Sites(...(args as SitesArguments))
}
