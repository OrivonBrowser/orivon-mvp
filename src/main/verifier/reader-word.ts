// What a read by address tells an app about the bytes it returns. For IPFS and Swarm content the host hashes only what its own sources read, so when an installed reader serves the
// record type, that reader's word is the check (`ServedFrom.checkedBy`), and what the Web3 Score providers rate it at limits what the word is worth. A page shows that rating as a cap on
// its level; a read by address carries no level, so the rating decides the one yes or no it gives (`checked` of `orivon.fetch`, the content a record's `fetch` returns), under the rule
// `readerWordCounts` states (ADR-TBD a protocol's report of an identity is believed up to its own level). Tied to the main process through the providers' ratings it is handed.
import type { SourceLevelFor } from '../browsing/site-trust.js'
import { protocolRowsOfContext } from './protocol-trust.js'
import { sourceLevelOf } from './source-level.js'
import type { ReaderWordAnswer, SiteProvenance } from '../../protocols/verifier-host/protocol.js'

/** How long a read waits for the providers' word on its reader before it goes by what they last said: as long as a page's trust waits for the rating of its source (`site-trust-reader.ts`). */
export const READER_RATING_WAIT_MS = 3_000

/**
 * Whether the word of the reader behind `row` is taken as the check of the bytes it served. It is unless a provider the person has on rates the reader Level 1: a reader nobody has rated, one
 * still being asked about and one the registry cannot name count, as they lend a page Level 2, and a reader rated Level 2 or above counts, a Level 4 reader fully. Never decided from the row's
 * id, scheme or package. Asks the providers at each call, so a rating that has moved since the last read decides this one; nothing is kept here. `settledFirst`: a rating the providers have settled answers without waiting, and only a reader no provider has settled yet is waited for (Site info's words, which show a rating and decide no load).
 */
export async function readerWordCounts (row: string, levelFor: SourceLevelFor | undefined, waitMs: number = READER_RATING_WAIT_MS, settledFirst = false): Promise<boolean> {
  if (levelFor === undefined) return true
  if (settledFirst) {
    // Asked with no wait: the providers are asked beside it, and what they last settled answers at once. A question Site info asks while a provider is out of reach would otherwise wait the whole `waitMs` for it, and the page's own look at the provider after that wait again.
    const settled = await levelFor(row, 0).catch(() => 'not rated' as const)
    if (typeof settled === 'object') return settled.level > 1
  }
  const rating = await levelFor(row, waitMs).catch(() => 'not rated' as const)
  return rating === 'not rated' || rating === 'pending' || rating.level > 1
}

/** The answer to `reader-word` `id` of the verifier host, naming `row`: whether the word of the reader behind `row` counts. An ask that fails is a word that does not count, so a failure never lets a read through. */
export async function answerReaderWord (counts: ((row: string) => Promise<boolean>) | undefined, id: number, row: string): Promise<ReaderWordAnswer> {
  if (counts === undefined) return { type: 'reader-word-answer', id, row, counts: false }
  try {
    return { type: 'reader-word-answer', id, row, counts: await counts(row) }
  } catch {
    return { type: 'reader-word-answer', id, row, counts: false }
  }
}

let rule: ((row: string, settledFirst?: boolean) => Promise<boolean>) | undefined

/** Sets how the person's providers rate a reader (`readerCountsOf`), which the host's questions and the record of a grant are answered by; until it is set, no reader's word counts. */
export function useReaderWordRule (counts: (row: string, settledFirst?: boolean) => Promise<boolean>): void { rule = counts }

/** Whether the word of the installed reader behind `row` counts now as the check of the bytes it served (`readerWordCounts`), asked as each question needs it. */
export async function readerWordNow (row: string, settledFirst = false): Promise<boolean> {
  return rule !== undefined && await rule(row, settledFirst)
}

/**
 * Whether the word of the reader that checked the bytes behind `provenance` counts now: true when no reader's word is what checked them (a page nothing named a reader for is judged by
 * the rest of its load), else `readerWordNow`. Asked at each question by Site info's words (`site-evidence.ts`), which therefore follow the rating now, and by the grant record for a page no tab shows a document of. The host's
 * header is the same rule asked of main through the host's own question (`answerReaderWord`): afresh for a document, a frame, a service worker's script and a principal's code, and answered from the last few seconds for
 * the other files of a page. A tab that shows a document records its grants under the word it loaded under (`loaded-under-origin.ts`) until it loads again; that word gates nothing on the page shown, it picks which grants a
 * later load nobody checked asks about again, and `checked` is the strict one. So a grant given while a document that loaded under `unchecked-https` is shown is recorded `checked` when something vouches for its bytes at the
 * grant: the reader's word counting now, or, for a claimed scheme's page, the integration that served it being uncapped at the load or at the grant. A document that loaded `checked` stays recorded `checked` when the rating
 * falls. Site info is the one surface that says what the rating is now, and it can differ from the load's word until the tab loads again. */
export async function checkerWordCounts (provenance: SiteProvenance, settledFirst = false): Promise<boolean> {
  const checker = provenance.servedFrom?.checkedBy ?? provenance.servedFrom?.keyedBy
  return checker === undefined || await readerWordNow(checker.id, settledFirst)
}

/** What `readerWordCounts` is asked through for the host's reads of a principal's code: the person's providers rate every row as they rate a page's source (`sourceLevelOf`), read at each ask. */
export function readerCountsOf (ctx: Parameters<typeof sourceLevelOf>[0] & Parameters<typeof protocolRowsOfContext>[0], scores: Parameters<typeof sourceLevelOf>[1]): (row: string, settledFirst?: boolean) => Promise<boolean> {
  const levelFor = sourceLevelOf(ctx, scores, protocolRowsOfContext(ctx))
  return async (row, settledFirst) => await readerWordCounts(row, levelFor, undefined, settledFirst === true)
}
