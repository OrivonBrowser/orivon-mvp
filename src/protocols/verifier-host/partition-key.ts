// The key a partition goes by in the IPFS node's store: base64url of
// sha256(salt || partition), 43 characters. The salt is per profile and goes
// nowhere but here (HostConfig), so the node's database holds no origin in
// plain text, and a database copied from one profile means nothing in another.

import { createHash } from 'node:crypto'
import type { FetchRoute } from './protocol.js'

export function partitionStoreKey (saltHex: string, partition: string): string {
  return createHash('sha256').update(Buffer.from(saltHex, 'hex')).update(partition).digest('base64url')
}

/**
 * The origin of the page a load is for, when `partition` names one: main makes the stamp the integration is handed from it and the generation a Delete of the site raised. A code read's partition
 * (`code:<principal>#<generation>`) already names its own generation, and a load with no profile space keeps nothing, so neither names an origin.
 */
export function pageOriginOf (partition: string | undefined): string | undefined {
  return partition === undefined || partition.startsWith('code:') ? undefined : partition
}

/**
 * `partition` as an integration is told of it on `route`: the direct route's is the partition itself, a tunnel's is under the tunnel's own name, so an integration
 * cannot tell that a site read through a tunnel is the one it saw read directly.
 */
export function partitionOnRoute (route: FetchRoute, partition: string): string {
  return route === 'direct' ? partition : `${route}\n${partition}`
}

/**
 * The scope a site's IPNS keys are kept under in the node: the same construction with a salt of its own, over `keys:` and the name of the site's
 * partition at generation 0. Clearing cached data replaces the partition salt and Delete retires the partition, so a key kept under either would
 * be out of reach afterwards; this salt is made once per profile and replaced by nothing.
 */
export function keyScopeOf (keyScopeSaltHex: string, keys: string): string {
  return partitionStoreKey(keyScopeSaltHex, `keys:${keys}`)
}
