// The one place a unit test names the shape of a content pointer: a test builds a pointer through one of these
// functions and never writes the fields out, so a change to how a pointer is shaped is a change to this file.
// Each function only builds: it checks nothing, because a test of a refusal needs a pointer that is wrong.

import type { ContentPointer } from '../records.js'

type OfKind<K extends ContentPointer['kind']> = Extract<ContentPointer, { readonly kind: K }>

/** Content named by its IPFS content id, as a CID string. */
export const ipfsContent = (cid: string): OfKind<'content'> => ({ kind: 'content', type: 'ipfs', identity: `cid:${cid}` })

/** Content named by its Swarm reference, as the CID string a pointer keeps. */
export const swarmContent = (cid: string): OfKind<'content'> => ({ kind: 'content', type: 'bzz', identity: `cid:${cid}` })

/** An IPNS name that is a public key, as the key's CID string. */
export const ipnsKey = (key: string): OfKind<'key'> => ({ kind: 'key', type: 'ipfs', key })

/** A DNS name whose published value is the record, with the value once it has been read. */
export const dnslinkName = (domain: string, target?: string): OfKind<'dnslink'> => ({ kind: 'dnslink', type: 'ipfs', domain, ...(target === undefined ? {} : { target }) })

/** Content named by an Arweave transaction id, in base64url. */
export const arweaveContent = (id: string): OfKind<'content'> => ({ kind: 'content', type: 'arw', identity: `arw:${id}` })

/** A torrent named by its info-hash in hex: 40 characters for version 1, 64 for version 2. */
export const magnetContent = (infohash: string, version: 1 | 2): OfKind<'content'> => ({ kind: 'content', type: 'magnet', identity: version === 2 ? `btmh:1220${infohash}` : `btih:${infohash}` })

/** An EthFS file named by the pointer of its File: `0x` and 40 hexadecimal digits. */
export const ethfsFile = (pointer: string): OfKind<'content'> => ({ kind: 'content', type: 'ethfs', identity: `ethfs:${pointer.slice(2)}` })

/** A pointer that names no content, for a test that reads the content id of a record that may have none. */
export const NOT_CONTENT: ContentPointer = { kind: 'unsupported', protocol: 'none' }

/** The content id a pointer to content of the `cid` form names (of the record type `type` when given), as the value after the form's prefix; undefined for any other pointer. */
export const cidOf = (pointer: ContentPointer, type?: string): string | undefined =>
  pointer.kind === 'content' && (type === undefined || pointer.type === type) && pointer.identity.startsWith('cid:') ? pointer.identity.slice('cid:'.length) : undefined

/** The word a test names what a pointer names by: the network its content is on, a key, or a DNS name. */
export const wordOf = (pointer: ContentPointer): string => {
  if (pointer.kind === 'key') return 'ipns-key'
  if (pointer.kind !== 'content') return pointer.kind
  return ({ ipfs: 'ipfs', bzz: 'swarm', arw: 'arweave' } as Readonly<Record<string, string>>)[pointer.type] ?? pointer.type
}
