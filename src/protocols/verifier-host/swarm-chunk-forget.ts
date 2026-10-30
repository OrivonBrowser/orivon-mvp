// Deleting the rows of some partitions from the Swarm chunk file: the statements run in one transaction, and the queues that
// hold rows not yet written for them.

import type { Statements } from './swarm-chunk-schema.js'

/** A partition key as `partitionStoreKey` makes it: base64url of a sha256. */
const SITE_KEY = /^[A-Za-z0-9_-]{43}$/

export function isPartitionKey (site: string): boolean {
  return SITE_KEY.test(site)
}

/** Deletes the chunks, their ages and the followed feed updates of the partition keys `sites`; says how many chunks and bytes went. */
export function forgetSites (statements: Statements, sites: ReadonlySet<string>): { removed: number, freed: number } {
  let removed = 0
  let freed = 0
  for (const site of sites) {
    freed += Number((statements.siteBytes.get(site) as { total: number }).total)
    statements.removeSiteFeeds.run(site)
    statements.removeSiteAge.run(site)
    removed += Number(statements.removeSiteChunks.run(site).changes)
  }
  return { removed, freed }
}

/** Forgets the entries of `queues` that belong to the partition keys `sites`; every key of a queue starts with its site, then a newline or ends. */
export function dropQueued (sites: ReadonlySet<string>, queues: ReadonlyArray<Map<string, unknown>>): void {
  for (const queue of queues) {
    for (const key of [...queue.keys()]) {
      const cut = key.indexOf('\n')
      if (sites.has(cut < 0 ? key : key.slice(0, cut))) queue.delete(key)
    }
  }
}
