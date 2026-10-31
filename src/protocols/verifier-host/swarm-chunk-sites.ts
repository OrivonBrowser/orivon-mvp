// The partition keys one partition's Swarm chunks are kept under: a site read through a tunnel is kept apart from the same site
// read directly (swarm-chunk-memory.ts), so forgetting a partition names a key for each route. Main computes the keys too, which
// is why this imports nothing of the host but the key function and a type.

import { partitionStoreKey } from './partition-key.js'
import type { TunnelRoute } from './protocol.js'

/** Every tunnel a site's chunks are kept apart for. The record type fails to compile here when a tunnel is added and not listed. */
const TUNNELS = Object.keys({ nym: 0, socks5: 0, integration: 0 } satisfies Record<TunnelRoute, 0>) as TunnelRoute[]

/** The name `partition`'s chunks are kept under on the route `namespace` names: the direct route's is empty, a tunnel's is its own name. */
export function chunkSite (namespace: string, partition: string): string {
  return namespace === '' ? partition : `${namespace}\n${partition}`
}

/** The keys the rows of `partition` are stored under in the database of `saltHex`, for the direct route and for each tunnel. */
export function chunkStoreKeys (saltHex: string, partition: string): string[] {
  return ['', ...TUNNELS].map((namespace) => partitionStoreKey(saltHex, chunkSite(namespace, partition)))
}
