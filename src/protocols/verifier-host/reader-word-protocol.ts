// What the verifier host asks of main before a principal's code is read through the row of an installed reader, and main's answer: whether that reader's word counts as the check of
// the bytes it serves. Ratings live in main, so the host never decides it. `protocol.ts` re-exports it, so the host's whole vocabulary stays one import.

/** The host asks whether the word of the installed reader behind row `row` counts now. Main answers with `reader-word-answer` of the same `id`. */
export interface ReaderWordAsk { readonly type: 'reader-word', readonly id: number, readonly row: string }

/**
 * Whether the word of the reader behind the row of `reader-word` `id` counts: the rule `orivon.fetch` is held to (`readerWordCounts`), asked afresh for what outlives a read (a document, a frame, a service worker's script, a principal's code) and kept a few seconds for a page's other files (`reader-word-asker.ts`). It names the row it answers for,
 * so an answer that reaches a host whose ask `id` was for another row is never taken as that ask's.
 */
export interface ReaderWordAnswer { readonly type: 'reader-word-answer', readonly id: number, readonly row: string, readonly counts: boolean }
