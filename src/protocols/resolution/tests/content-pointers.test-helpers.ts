// The one place a unit test names the shape of a content pointer: a test builds a pointer through one of these
// functions and never writes the fields out, so a change to how a pointer is shaped is a change to this file.
// Each function only builds: it checks nothing, because a test of a refusal needs a pointer that is wrong.

import type { ContentPointer } from '../records.js'

type OfKind<K extends ContentPointer['kind']> = Extract<ContentPointer, { readonly kind: K }>

/** Content named by its IPFS content id, as a CID string. */
export const ipfsContent = (cid: string): OfKind<'ipfs'> => ({ kind: 'ipfs', cid })

/** Content named by its Swarm reference, as the CID string a pointer keeps. */
export const swarmContent = (cid: string): OfKind<'swarm'> => ({ kind: 'swarm', cid })

/** An IPNS name that is a public key, as the key's CID string. */
export const ipnsKey = (key: string): OfKind<'ipns-key'> => ({ kind: 'ipns-key', key })

/** Content named by an Arweave transaction id, in base64url. */
export const arweaveContent = (id: string): OfKind<'arweave'> => ({ kind: 'arweave', id })

/** A torrent named by its info-hash in hex: 40 characters for version 1, 64 for version 2. */
export const magnetContent = (infohash: string, version: 1 | 2): OfKind<'magnet'> => ({ kind: 'magnet', infohash, version })

/** An EthFS file named by the pointer of its File: `0x` and 40 hexadecimal digits. */
export const ethfsFile = (pointer: string): OfKind<'ethfs'> => ({ kind: 'ethfs', pointer })
