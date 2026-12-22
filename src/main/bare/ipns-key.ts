// The one spelling of an IPNS key that a host label uses, and the origin an app published under a key is served at. Pure
// string work that asks the address table nothing: which integration serves `ipns` addresses now, or whether one does, never
// changes which key an origin names. Who read the files kept for that origin is `reader-gate.ts`'s question.
import { CID } from 'multiformats/cid'
import { base36 } from 'multiformats/bases/base36'
import { base58btc } from 'multiformats/bases/base58'
import * as Digest from 'multiformats/hashes/digest'
import type { MultihashDigest } from 'multiformats/hashes/interface'
import { labelFor } from '../../protocols/address.js'
import { ADDRESS_SUFFIX } from '../../protocols/protocol.js'

export const IPNS_SCHEME = 'ipns'
const LIBP2P_KEY = 0x72
/** The most an origin named by a key may hold: a label of 63 characters and the rest of its host. */
const MAX_ORIGIN = 100

/** A key as a CIDv1 libp2p-key in base36, whichever of its spellings it came in; undefined for anything else. */
export function canonicalKey (name: string): string | undefined {
  let multihash: MultihashDigest | undefined
  try {
    multihash = CID.parse(name, name.startsWith('k') ? base36 : undefined).multihash
  } catch {
    try {
      // A bare base58 peer ID (`12D3Koo...`, `Qm...`), which has no multibase prefix.
      multihash = Digest.decode(base58btc.baseDecode(name))
    } catch {
      return undefined
    }
  }
  return CID.createV1(LIBP2P_KEY, multihash).toString(base36)
}

/** `https://<key>.ipns.orivon`; undefined for a key no host label can hold. */
export function originOfKey (key: string): string | undefined {
  return labelFor(key) === key ? `https://${key}.${IPNS_SCHEME}.${ADDRESS_SUFFIX}` : undefined
}

/** The key an origin is named by, only for `https://<key>.ipns.orivon` in its one spelling; else null. */
export function keyOfOrigin (origin: string): string | null {
  if (origin.length > MAX_ORIGIN) return null
  const label = /^https:\/\/([a-z0-9]+)\./.exec(origin)?.[1]
  const key = label === undefined ? undefined : canonicalKey(label)
  return key !== undefined && originOfKey(key) === origin ? key : null
}
