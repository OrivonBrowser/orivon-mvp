// The address a page names a bundle by, read once in main. Only an immutable address counts: the content identifier of IPFS or the reference of
// Swarm, which a name or a key cannot stand for, so the files that are shown are the files that are added. The origin it is served at is the
// one the loader reads the manifest from, exactly as for a site the person typed.
import { BUILTIN_ADDRESSES } from '../../protocols/builtin.js'
import { canonicalCid } from '../../protocols/ipfs/names.js'
import { parseReference, referenceCid } from '../../protocols/swarm/reference.js'

const ADDRESS = /^(ipfs|bzz):\/\/([A-Za-z0-9]{1,128})$/
const SHA256 = /^sha256:[0-9a-f]{64}$/

/** The origin `address` is served at, or undefined when it is not `ipfs://<cid>` or `bzz://<reference>` (a path, a name, a key and any other scheme included). */
export function contentOrigin (address: string): string | undefined {
  const match = ADDRESS.exec(address)
  const [scheme, name] = [match?.[1], match?.[2]]
  if (scheme === undefined || name === undefined) return undefined
  if (scheme === 'ipfs') {
    const cid = canonicalCid(name)
    return cid === undefined ? undefined : BUILTIN_ADDRESSES.originFor('ipfs', cid)
  }
  const reference = parseReference(name)
  return reference === undefined ? undefined : BUILTIN_ADDRESSES.originFor('bzz', referenceCid(reference))
}

/** Whether `text` is a bundle hash as the install computes it: `sha256:` and 64 lower-case hex digits. */
export const isBundleHash = (text: string): boolean => SHA256.test(text)
