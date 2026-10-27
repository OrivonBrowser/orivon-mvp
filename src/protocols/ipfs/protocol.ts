import { defineProtocol } from '../protocol.js'
import type { Protocol } from '../protocol.js'
import { createIpfsAddressResolvers } from './address-resolver.js'
import { IPFS } from './descriptor.js'
import type { ResolveTxt } from './dnslink.js'
import { createIpfsGatherer } from './gatherer.js'
import type { IpfsGathererOptions } from './gatherer.js'
import type { DataGatherer } from '../resolution/providers.js'

/** The gatherers of IPFS, by the load-order row each one is: Orivon's own node when the host has one, and the public gateways. */
export interface IpfsSources {
  readonly node?: DataGatherer
  readonly gateways: DataGatherer
}

/** IPFS as a protocol over the public gateways alone: `ipfs://` and `ipns://` addresses, and the row `ipfs-gateways` that loads any record naming IPFS content, `.eth` names' included. */
export function ipfsProtocol (options: IpfsGathererOptions): Protocol {
  return ipfsProtocolOf({ gateways: createIpfsGatherer(options) }, options.resolveTxt)
}

/** The same protocol over gatherers chosen by the caller: a row for the node when it gives one. `resolveTxt` reads the records of an `ipns://` DNS name. */
export function ipfsProtocolOf (sources: IpfsSources, resolveTxt: ResolveTxt): Protocol {
  return defineProtocol(IPFS, {
    resolvers: createIpfsAddressResolvers({ resolveTxt }),
    sources: [
      ...(sources.node === undefined ? [] : [{ row: 'ipfs-node', gatherer: sources.node }]),
      { row: 'ipfs-gateways', gatherer: sources.gateways }
    ]
  })
}
