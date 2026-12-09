// The files in the verifier's folder of the profile that hold Swarm chunks, or the floors of Swarm feeds, an earlier build kept: nothing writes or opens them now, and the package's main side
// deletes every one when it starts (`swarm-chunk-sweep.ts`). One chunk database per salt: its name carries the first 16 hex of sha256(salt), so a replaced salt
// leaves files that nothing opens and anything can find. The feed file belongs to no site, so no deletion of a site ever reached it.

import { createHash } from 'node:crypto'

/** A database and the files SQLite keeps beside it. */
const SIDE_FILES = ['', '-wal', '-shm', '-journal'] as const
const NAME = new RegExp(`^swarm-chunks-([0-9a-f]{16})\\.db(?:${SIDE_FILES.slice(1).join('|')})?$`)
/** The file an earlier build kept the newest index seen of each Swarm feed in, for every site together, and what the write of it leaves beside it (a temporary copy, by process). */
const FEED_INDEXES = /^swarm-feed-indexes\.json(?:\.\d+)?(?:\.tmp)?$/

/** The id a salt's database is named by: 64 bits of sha256(salt), which name nothing a person visited. */
export function swarmChunkId (saltHex: string): string {
  return createHash('sha256').update(Buffer.from(saltHex, 'hex')).digest('hex').slice(0, 16)
}

/** The name of the database file a build that kept chunks gave `saltHex`. */
export function swarmChunkFile (saltHex: string): string {
  return `swarm-chunks-${swarmChunkId(saltHex)}.db`
}

/** Of `names`, the files an earlier build kept: a chunk database and its side files, and the list of the feeds it followed with its temporary file. */
export function swarmChunkFilesIn (names: readonly string[]): string[] {
  return names.filter((name) => NAME.test(name) || FEED_INDEXES.test(name))
}

/**
 * Of `names`, the file of feed floors and its temporary copies. The floors were one map for the whole profile, so carrying them into the Swarm reader would hand what any one site
 * had read to every other site's reads (their search start, which a site could time): they are deleted, and each feed's floor starts again from the first update the node serves.
 */
export function swarmFeedFilesIn (names: readonly string[]): string[] {
  return names.filter((name) => FEED_INDEXES.test(name))
}
