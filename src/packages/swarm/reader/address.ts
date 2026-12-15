// The address of `bzz://`, parsed: it already names the content (the root chunk's address), so reading one is parsing it and nothing is looked up. A reference is written one way
// only, a CIDv1 of codec swarm-manifest over keccak-256, so that one site has one origin; every other spelling of it is refused with the canonical one named.
import { MAX_ADDRESS_NAME } from '../../../protocols/address.js'
import { ResolutionError } from '../../../protocols/resolution/records.js'
import type { ContentPointer } from '../../../protocols/resolution/records.js'
import { swarmContentPointer, isEncryptedReference, parseReference, referenceCid } from '../../../protocols/swarm/reference.js'

/** The canonical spelling of the reference `name` writes in any form this build reads. Throws `invalid-name`, or `unsupported` for an encrypted reference. */
export function canonicalCid (name: string): string {
  if (isEncryptedReference(name)) throw new ResolutionError('unsupported', `bzz://${name.slice(0, 16)}... is an encrypted reference, which this version of Orivon does not read`)
  // CID parsing is quadratic in the length of what it is given.
  const reference = name.includes('/') || name.length > MAX_ADDRESS_NAME ? undefined : parseReference(name)
  if (reference === undefined) throw new ResolutionError('invalid-name', `bzz://${name.slice(0, 80)} is not a Swarm reference this build can load`)
  return referenceCid(reference)
}

export function addressPointer (cid: string): ContentPointer {
  return swarmContentPointer(cid)
}
