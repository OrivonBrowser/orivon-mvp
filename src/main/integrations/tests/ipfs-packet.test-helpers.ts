// The IPFS package as the registry holds it once the build has added it: its reader and the two rows it declares, under the ids the registry gives them. For the specs that
// need real rows where an earlier build had two built-in ones.
import { expect } from 'vitest'
import { declaredRowsOf } from '../../../integrations/load-rows.js'
import { IPFS_DECLARATION } from '../../../packages/ipfs/integration/declaration.js'
import { IPFS_PACKET } from '../../../packages/ipfs/listing.js'
import { rowCarriesOf } from '../../preinstalled/listed.js'
import { originOf } from '../../preinstalled/snapshot.js'
import type { IntegrationsService } from '../integrations-service.js'
import { installed } from './support.js'

export const IPFS_PACKET_ORIGIN = originOf(IPFS_PACKET)
/** What the packet says each earlier row became: the earlier id and the registry's id for the row that took its place. */
export const IPFS_CARRIES = rowCarriesOf([IPFS_PACKET])
export const IPFS_NODE_ROW = `${IPFS_PACKET_ORIGIN}#ipfs@ipfs.node`
export const IPFS_GATEWAYS_ROW = `${IPFS_PACKET_ORIGIN}#ipfs@ipfs.gateways`

/** Adds the packet's reader and each row it declares to `service`, as the build's install does. */
export function installIpfsPacket (service: Pick<IntegrationsService, 'install'>): void {
  const rows = declaredRowsOf(IPFS_DECLARATION).map((facts) => installed(IPFS_DECLARATION, facts.record, IPFS_PACKET_ORIGIN, { row: { record: facts.record, ...(facts.rowId === undefined ? {} : { id: facts.rowId }) } }))
  for (const input of [installed(IPFS_DECLARATION, 'ipfs', IPFS_PACKET_ORIGIN), ...rows]) expect(service.install(input).ok).toBe(true)
}
