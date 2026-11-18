// The address a page names a bundle by, read once in main. Only an immutable address counts: the content identifier of IPFS or the reference of
// Swarm, which a name or a key cannot stand for, so the files that are shown are the files that are added. The origin it is served at is the
// one the loader reads the manifest from, exactly as for a site the person typed.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../protocols/swarm/reference.js'

const ADDRESS = /^(ipfs|bzz):\/\/([A-Za-z0-9]{1,128})$/
const SHA256 = /^sha256:[0-9a-f]{64}$/

/** What an address names: the origin it is served at, and the content identifier it is the address of. */
export interface ContentName {
  readonly origin: string
  /** The identifier of the root the address names itself (for a Swarm reference, the one its own content identifier stands for), never one a name, a key or a feed leads to. */
  readonly cid: string
}

const named = (origin: string | undefined, cid: string): ContentName | undefined => origin === undefined ? undefined : { origin, cid }

/** What `address` names, or undefined when it is not `ipfs://<cid>` or `bzz://<reference>` (a path, a name, a key and any other scheme included). */
export function contentName (address: string): ContentName | undefined {
  const match = ADDRESS.exec(address)
  const [scheme, name] = [match?.[1], match?.[2]]
  if (scheme === undefined || name === undefined) return undefined
  if (scheme === 'ipfs') {
    const cid = canonicalCid(name)
    return cid === undefined ? undefined : named(BUILTIN_ADDRESSES.originFor('ipfs', cid), cid)
  }
  const reference = parseReference(name)
  if (reference === undefined) return undefined
  const cid = referenceCid(reference)
  return named(BUILTIN_ADDRESSES.originFor('bzz', cid), cid)
}

/** Whether `text` is a bundle hash as the install computes it: `sha256:` and 64 lower-case hex digits. */
export const isBundleHash = (text: string): boolean => SHA256.test(text)
