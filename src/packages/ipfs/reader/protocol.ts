import { defineProtocol } from '../../../protocols/protocol.js'
import type { LoadSource, Protocol } from '../../../protocols/protocol.js'
import { createIpfsAddressResolvers } from './address-resolver.js'
import { IPFS } from './descriptor.js'
import type { ResolveTxt } from '../../../protocols/ipfs/dnslink.js'
import { createIpfsGatherer } from '../../../protocols/ipfs/gatherer.js'
import type { IpfsGathererOptions } from '../../../protocols/ipfs/gatherer.js'
import type { DataGatherer } from '../../../protocols/resolution/providers.js'

/** The gatherers of IPFS, by the load-order row each one is: Orivon's own node when the host has one, and the public gateways. */
export interface IpfsSources {
  readonly node?: DataGatherer
  readonly gateways: DataGatherer
}

/** IPFS as a protocol over the public gateways alone: `ipfs://` and `ipns://` addresses, and the row `ipfs-gateways` that loads any record naming IPFS content, `.eth` names' included. */
export function ipfsProtocol (options: IpfsGathererOptions, installed: readonly LoadSource[] = []): Protocol {
  return ipfsProtocolOf({ gateways: createIpfsGatherer(options) }, options.resolveTxt, installed)
}

/**
 * The same protocol over gatherers chosen by the caller: a row for the node when it gives one, and `installed`, the rows installed integrations
 * brought (`verifier-host/endpoint-sources.ts`). `resolveTxt` reads the records of an `ipns://` DNS name.
 */
export function ipfsProtocolOf (sources: IpfsSources, resolveTxt: ResolveTxt, installed: readonly LoadSource[] = []): Protocol {
  return defineProtocol(IPFS, {
    resolvers: createIpfsAddressResolvers({ resolveTxt }),
    sources: [
      ...(sources.node === undefined ? [] : [{ row: 'ipfs-node', gatherer: sources.node }]),
      { row: 'ipfs-gateways', gatherer: sources.gateways },
      ...installed
    ]
  })
}
