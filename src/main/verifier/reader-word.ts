// What a read by address tells an app about the bytes it returns. For IPFS and Swarm content the host hashes only what its own sources read, so when an installed reader serves the
// record type, that reader's word is the check (`ServedFrom.checkedBy`), and what the Web3 Score providers rate it at limits what the word is worth. A page shows that rating as a cap on
// its level; a read by address carries no level, so the rating decides the one yes or no it gives (`checked` of `orivon.fetch`, the content a record's `fetch` returns), under the rule
// `readerWordCounts` states (ADR-TBD a protocol's report of an identity is believed up to its own level). Tied to the main process through the providers' ratings it is handed.
import type { SourceLevelFor } from '../browsing/site-trust.js'

/** How long a read waits for the providers' word on its reader before it goes by what they last said: as long as a page's trust waits for the rating of its source (`site-trust-reader.ts`). */
export const READER_RATING_WAIT_MS = 3_000

/**
 * Whether the word of the reader behind `row` is taken as the check of the bytes it served. It is unless a provider the person has on rates the reader Level 1: a reader nobody has rated, one
 * still being asked about and one the registry cannot name count, as they lend a page Level 2, and a reader rated Level 2 or above counts, a Level 4 reader fully. Never decided from the row's
 * id, scheme or package. Asks the providers at each call, so a rating that has moved since the last read decides this one; nothing is kept here.
 */
export async function readerWordCounts (row: string, levelFor: SourceLevelFor | undefined, waitMs: number = READER_RATING_WAIT_MS): Promise<boolean> {
  if (levelFor === undefined) return true
  const rating = await levelFor(row, waitMs).catch(() => 'not rated' as const)
  return rating === 'not rated' || rating === 'pending' || rating.level > 1
}
