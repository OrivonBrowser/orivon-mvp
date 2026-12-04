// IPFS as a protocol of the verifier host's walk, for the specs of the layers that serve and load a protocol (the server, the budgets, the registry): the descriptor, the resolvers
// of `ipfs://` and `ipns://` addresses (the DNSLink values of a DNS name read here as the browser reads them), and the rows over a gatherer. The browser itself holds no such protocol:
// the reader is the package's integration (`../../integration/row.ts`).
import { defineProtocol, describeProtocol } from '../../../../protocols/protocol.js'
import type { LoadSource, Protocol } from '../../../../protocols/protocol.js'
import { RESOLVER_TITLES, ResolutionError } from '../../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import type { DataGatherer, NameResolver } from '../../../../protocols/resolution/providers.js'
import { dnslinkRecords } from '../../../../protocols/ipfs/dnslink.js'
import type { ResolveTxt } from '../../../../protocols/ipfs/dnslink.js'
import { createIpfsGatherer } from '../../../../protocols/ipfs/gatherer.js'
import type { IpfsGathererOptions } from '../../../../protocols/ipfs/gatherer.js'
import { addressPointer, addressSpelling, addressTarget } from '../address-resolver.js'
import type { AddressScheme } from '../address-resolver.js'

/** `ipfs://<cid>` and `ipns://<key or DNSLink name>`. */
export const IPFS = describeProtocol({
  id: 'ipfs',
  schemes: ['ipfs', 'ipns'],
  topLevelDomains: [],
  loadingScreen: { title: 'Loading from IPFS', detail: 'Every block is checked against its content address before it is shown.' }
})

function addressResolver (scheme: AddressScheme, resolveTxt: ResolveTxt): NameResolver {
  return {
    id: `${scheme}-address`,
    title: RESOLVER_TITLES[scheme],
    namespaces: [`${scheme}:`],
    canonicalName: (name) => addressSpelling(addressTarget(scheme, name)),
    async resolve (name, signal = new AbortController().signal): Promise<NameRecord[]> {
      const target = addressTarget(scheme, name)
      // One site, one origin: a CID reached through a second spelling would be a second origin with its own grants.
      if (addressSpelling(target) !== name) throw new ResolutionError('invalid-name', `${scheme}://${name} is not in canonical form (${addressSpelling(target)})`)
      if (target.kind === 'dnslink') return await dnslinkRecords(target.domain, resolveTxt, signal)
      return [{ type: 'contenthash', pointer: addressPointer(target), provenance: { via: 'address' } }]
    }
  }
}

export function createIpfsAddressResolvers (options: { readonly resolveTxt: ResolveTxt }): NameResolver[] {
  return [addressResolver('ipfs', options.resolveTxt), addressResolver('ipns', options.resolveTxt)]
}

/** The gatherers of IPFS, by the load-order row each one is. */
export interface IpfsSources {
  readonly node?: DataGatherer
  readonly gateways: DataGatherer
}

/** IPFS as a protocol over the public gateways alone. */
export function ipfsProtocol (options: IpfsGathererOptions, installed: readonly LoadSource[] = []): Protocol {
  return ipfsProtocolOf({ gateways: createIpfsGatherer(options) }, options.resolveTxt, installed)
}

/** The same protocol over gatherers chosen by the caller: a row for the node when it gives one, and `installed`. */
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
