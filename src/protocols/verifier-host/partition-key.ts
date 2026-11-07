// The key a partition goes by in the IPFS node's store: base64url of
// sha256(salt || partition), 43 characters. The salt is per profile and goes
// nowhere but here (HostConfig), so the node's database holds no origin in
// plain text, and a database copied from one profile means nothing in another.

import { createHash } from 'node:crypto'

export function partitionStoreKey (saltHex: string, partition: string): string {
  return createHash('sha256').update(Buffer.from(saltHex, 'hex')).update(partition).digest('base64url')
}

/**
 * The scope a site's IPNS keys are kept under in the node: the same construction with a salt of its own, over `keys:` and the name of the site's
 * partition at generation 0. Clearing cached data replaces the partition salt and Delete retires the partition, so a key kept under either would
 * be out of reach afterwards; this salt is made once per profile and replaced by nothing.
 */
export function keyScopeOf (keyScopeSaltHex: string, keys: string): string {
  return partitionStoreKey(keyScopeSaltHex, `keys:${keys}`)
}
