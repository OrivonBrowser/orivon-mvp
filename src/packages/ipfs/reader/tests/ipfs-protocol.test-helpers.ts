// IPFS as a protocol of the verifier host's walk, for the specs of the layers that serve and load a protocol (the server, the budgets, the registry): the descriptor, the resolvers
// of `ipfs://` and `ipns://` addresses (the DNSLink values of a DNS name read here as the browser reads them). The browser itself holds no such protocol:
// the reader is the package's integration (`../../integration/row.ts`).
import { describeProtocol } from '../../../../protocols/protocol.js'
import { ResolutionError } from '../../../../protocols/resolution/records.js'
import type { NameRecord } from '../../../../protocols/resolution/records.js'
import type { NameResolver } from '../../../../protocols/resolution/providers.js'
import { dnslinkRecords } from '../../../../protocols/resolution/dnslink.js'
import type { ResolveTxt } from '../../../../protocols/resolution/dnslink.js'
import { addressPointer, addressSpelling, addressTarget } from '../address-resolver.js'
import type { AddressScheme } from '../address-resolver.js'

/** `ipfs://<cid>` and `ipns://<key or DNSLink name>`. */
export const IPFS = describeProtocol({
  id: 'ipfs',
  schemes: ['ipfs', 'ipns'],
  topLevelDomains: [],
  loadingScreen: { title: 'Loading from IPFS', detail: 'Every block is checked against its content address before it is shown.' }
})

/** What the address resolvers of the two schemes are called on the loading screen. */
const TITLES: Readonly<Record<AddressScheme, string>> = { ipfs: 'IPFS', ipns: 'IPNS' }

function addressResolver (scheme: AddressScheme, resolveTxt: ResolveTxt): NameResolver {
  return {
    id: `${scheme}-address`,
    title: TITLES[scheme],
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
