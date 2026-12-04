// The resolvers for `ipfs://` and `ipns://` addresses. The address already
// names the content, so resolving one is parsing it: nothing is looked up,
// and the gatherer follows an IPNS key from there. A DNS name is the exception:
// its DNSLink values are its records, read here so the walk can try each.

import { RESOLVER_TITLES, ResolutionError } from '../../../protocols/resolution/records.js'
import type { ContentPointer, NameRecord } from '../../../protocols/resolution/records.js'
import type { NameResolver } from '../../../protocols/resolution/providers.js'
import { dnslinkRecordType } from '../../../protocols/resolution/pointer-text.js'
import { withTimeout } from '../../../protocols/resolution/timing.js'
import { MAX_ADDRESS_NAME } from '../../../protocols/address.js'
import { ddocTxtOf, dnslinkValues } from '../../../protocols/ipfs/dnslink.js'
import type { ResolveTxt } from '../../../protocols/ipfs/dnslink.js'
import { parseContentPath } from '../../../protocols/ipfs/names.js'
import type { PathTarget } from '../../../protocols/ipfs/names.js'

/** How long a name waits for its `DDOC=` record after its DNSLink values have answered: the record is a check, and never holds a load. */
export const DDOC_TXT_GRACE_MS = 1000

type AddressScheme = 'ipfs' | 'ipns'

function targetOf (scheme: AddressScheme, name: string): PathTarget {
  // CID and base58 parsing are quadratic in the length of what they are given.
  const target = name.includes('/') || name.length > MAX_ADDRESS_NAME ? undefined : parseContentPath(`/${scheme}/${name}`)
  if (target === undefined) throw new ResolutionError('invalid-name', `${scheme}://${name} is not ${scheme === 'ipfs' ? 'a CID' : 'an IPNS key or DNSLink name'} this build can load`)
  return target
}

function spelling (target: PathTarget): string {
  switch (target.kind) {
    case 'ipfs': return target.cid.toString()
    case 'ipns-key': return target.key
    case 'dnslink': return target.domain
  }
}

function pointerOf (target: PathTarget): ContentPointer {
  switch (target.kind) {
    case 'ipfs': return { kind: 'ipfs', cid: target.cid.toString() }
    case 'ipns-key': return { kind: 'ipns-key', key: target.key }
    case 'dnslink': return { kind: 'dnslink', domain: target.domain }
  }
}

/**
 * One record per usable DNSLink value of `domain`, in the order the values sort: the first IPFS value is the Site Owner Default,
 * the rest are `ipfs` records, and an Arweave or torrent value is typed as such. A `DDOC=` record on the domain follows them.
 */
async function dnslinkRecords (domain: string, resolveTxt: ResolveTxt, signal: AbortSignal): Promise<NameRecord[]> {
  const lookups = new AbortController()
  const together = AbortSignal.any([signal, lookups.signal])
  try {
    const values = dnslinkValues(domain, resolveTxt, together)
    const ddoc = ddocTxtOf(domain, resolveTxt, together)
    const usable = (await values).flatMap((value) => {
      const type = dnslinkRecordType(value)
      return type === undefined ? [] : [{ value, type }]
    })
    if (usable.length === 0) throw new ResolutionError('not-found', `${domain} publishes no DNSLink`)
    const firstIpfs = usable.findIndex((entry) => entry.type === 'ipfs')
    const records: NameRecord[] = usable.map(({ value, type }, index): NameRecord => ({
      type: index === firstIpfs ? 'contenthash' : type,
      key: 'dnslink',
      pointer: { kind: 'dnslink', domain, target: value },
      provenance: { via: 'address' }
    }))
    // The lookup never rejects: only the wait for it can, and then the name goes on without it.
    const anchor = await withTimeout(ddoc, DDOC_TXT_GRACE_MS, 'the DDOC record').catch(() => undefined)
    return anchor === undefined ? records : [...records, { type: 'ddoc', key: 'ddoc-txt', pointer: { kind: 'ddoc-root', bundleHash: anchor.bundleHash }, provenance: { via: 'dns', domain } }]
  } finally {
    lookups.abort()
  }
}

function addressResolver (scheme: AddressScheme, resolveTxt: ResolveTxt): NameResolver {
  return {
    id: `${scheme}-address`,
    title: RESOLVER_TITLES[scheme],
    namespaces: [`${scheme}:`],
    canonicalName: (name) => spelling(targetOf(scheme, name)),
    async resolve (name, signal = new AbortController().signal): Promise<NameRecord[]> {
      const target = targetOf(scheme, name)
      // One site, one origin: a CID reached through a second spelling would be a second origin with its own grants.
      if (spelling(target) !== name) throw new ResolutionError('invalid-name', `${scheme}://${name} is not in canonical form (${spelling(target)})`)
      if (target.kind === 'dnslink') return await dnslinkRecords(target.domain, resolveTxt, signal)
      return [{ type: 'contenthash', pointer: pointerOf(target), provenance: { via: 'address' } }]
    }
  }
}

export function createIpfsAddressResolvers (options: { readonly resolveTxt: ResolveTxt }): NameResolver[] {
  return [addressResolver('ipfs', options.resolveTxt), addressResolver('ipns', options.resolveTxt)]
}
