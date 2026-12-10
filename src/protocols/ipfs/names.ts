// The names an IPNS or DNSLink value can hold, parsed into one canonical
// form each, or refused.

import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import type { MultihashDigest } from 'multiformats/hashes/interface'
import { dnsName } from '../resolution/dns-name.js'

const LIBP2P_KEY = 0x72

export type PathTarget =
  | { readonly kind: 'ipfs', readonly cid: CID }
  | { readonly kind: 'ipns-key', readonly key: string }
  | { readonly kind: 'dnslink', readonly domain: string }

/** A CID as CIDv1 in base32, whichever version and base it came in; undefined for anything else. Defined with the standards' one spelling of a content id, and exported here under the name the packages import. */
export { canonicalContentId as canonicalCid } from '../../standards/content-id.js'

/** A key as a CIDv1 libp2p-key in base36, whichever of its forms it came in. */
export function canonicalKey (name: string): string | undefined {
  let multihash: MultihashDigest | undefined
  try {
    multihash = CID.parse(name, name.startsWith('k') ? base36 : undefined).multihash
  } catch {
    try {
      // A bare base58 peer ID ("12D3Koo...", "Qm..."), which has no multibase prefix.
      multihash = Digest.decode(base58btc.baseDecode(name))
    } catch {
      return undefined
    }
  }
  return CID.createV1(LIBP2P_KEY, multihash).toString(base36)
}

/**
 * `/ipfs/<cid>`, `/ipns/<key>` or `/ipns/<domain>`. A path after the name is
 * refused rather than followed: a site root inside another DAG is not
 * something this build serves. A CIDv0 comes back as CIDv1, the only form
 * a pin records.
 */
export function parseContentPath (value: string): PathTarget | undefined {
  const match = /^\/(ipfs|ipns)\/([^/]+)\/?$/.exec(value.trim())
  if (match === null) return undefined
  const [, namespace, name] = match as unknown as [string, 'ipfs' | 'ipns', string]
  if (namespace === 'ipfs') {
    try {
      return { kind: 'ipfs', cid: CID.parse(name).toV1() }
    } catch {
      return undefined
    }
  }
  if (name.includes('.')) {
    const domain = dnsName(name)
    return domain === undefined ? undefined : { kind: 'dnslink', domain }
  }
  const key = canonicalKey(name)
  return key === undefined ? undefined : { kind: 'ipns-key', key }
}

/** The key a name record names when it is an `ipns` record holding `ipns://<key>` with a key of at most `maxLength` characters; undefined for any other record, one that names a DNS name included. */
export function ipnsRecordKey (record: { readonly type: string, readonly value: string }, maxLength: number): string | undefined {
  if (record.type !== 'ipns' || !record.value.startsWith('ipns://')) return undefined
  const target = parseContentPath(`/ipns/${record.value.slice('ipns://'.length)}`)
  return target?.kind === 'ipns-key' && target.key.length <= maxLength ? target.key : undefined
}
