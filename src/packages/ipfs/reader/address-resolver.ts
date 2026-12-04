// The addresses of `ipfs://` and `ipns://`, parsed: the address already names the content, so reading one is parsing it and nothing is looked up. A DNS name is the one
// address whose records are not here: its DNSLink values are read by the browser (`../../../protocols/ipfs/dnslink.ts`), which hands the reader the record they resolve to.

import { MAX_ADDRESS_NAME } from '../../../protocols/address.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { ContentPointer } from '../../../protocols/resolution/records.js'
import { parseContentPath } from '../../../protocols/ipfs/names.js'
import type { PathTarget } from '../../../protocols/ipfs/names.js'

export type AddressScheme = 'ipfs' | 'ipns'

export function addressTarget (scheme: AddressScheme, name: string): PathTarget {
  // CID and base58 parsing are quadratic in the length of what they are given.
  const target = name.includes('/') || name.length > MAX_ADDRESS_NAME ? undefined : parseContentPath(`/${scheme}/${name}`)
  if (target === undefined) throw new ResolutionError('invalid-name', `${scheme}://${name} is not ${scheme === 'ipfs' ? 'a CID' : 'an IPNS key or DNSLink name'} this build can load`)
  return target
}

export function addressSpelling (target: PathTarget): string {
  switch (target.kind) {
    case 'ipfs': return target.cid.toString()
    case 'ipns-key': return target.key
    case 'dnslink': return target.domain
  }
}

export function addressPointer (target: PathTarget): ContentPointer {
  switch (target.kind) {
    case 'ipfs': return { kind: 'ipfs', cid: target.cid.toString() }
    case 'ipns-key': return { kind: 'ipns-key', key: target.key }
    case 'dnslink': return { kind: 'dnslink', domain: target.domain }
  }
}
