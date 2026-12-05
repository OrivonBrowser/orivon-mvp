// What the IPFS card of Available networks reads of the load order: whether the node on this computer is the source IPFS is read from, and whether a row that reads IPFS over the
// network only (public gateways) is On. The same two answers the verifier's host is configured by, over the rows the registry's integrations declare, so the card says what the
// host does and no id of a row, nor what an earlier build called it, is named here. Tied to Electron through the registry it reads.
import type { IntegrationsService } from '../integrations/integrations-service.js'
import { loadOrderOf } from '../integrations/builtins/loading.js'
import { ipfsGatewaysOn, ipfsNodeRowUsed } from '../verifier/host-config.js'
import { rowSourcesOf } from '../verifier/scheme-claims.js'

export interface IpfsSources {
  /** A row that reads IPFS through the node on this computer is read (its reader holds ipfs://) and is not Off. */
  readonly node: boolean
  /** A row that reads IPFS over the network only, of the reader's own, is On. */
  readonly gateways: boolean
}

/** The IPFS sources in `registry` now. */
export function ipfsSourcesOf (registry: Pick<IntegrationsService, 'entries' | 'revocationOf' | 'onChange'>): IpfsSources {
  const order = loadOrderOf(registry.entries())
  const sources = rowSourcesOf(registry)
  return { node: ipfsNodeRowUsed(order, sources), gateways: ipfsGatewaysOn(order, sources) }
}
