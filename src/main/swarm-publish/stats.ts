// What the report says of publishing to Swarm: how uploads, feed makings and feed updates ended, what the check before publishing and the person
// answered, and how the feed keys are kept. Counts and fixed words only: a content id, a reference, a feed's owner or topic, a label or a batch id has
// no place here, in the log line each outcome writes or in the report.

import type { SwarmPublishingReading } from '../diagnostics/diagnostics-facts.js'

/** How an upload ended: `paused-then-done` is one that stalled on the network's credit and finished anyway. */
export const UPLOAD_OUTCOMES = ['done', 'paused-then-done', 'failed', 'gate-refused', 'declined', 'no-batch', 'invalid', 'unavailable', 'stopped'] as const
export type UploadOutcome = typeof UPLOAD_OUTCOMES[number]
export const FEED_OUTCOMES = ['done', 'again', 'failed', 'no-batch', 'invalid', 'unavailable', 'unreadable', 'stopped'] as const
export type FeedOutcome = typeof FEED_OUTCOMES[number]
export const VERDICT_KINDS = ['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned'] as const
export type SwarmVerdict = typeof VERDICT_KINDS[number]
export const SHEET_ANSWERS = ['asked', 'publish', 'not-now', 'remembered', 'given-by-scan', 'switched-off', 'previewed', 'notice'] as const
export type SwarmSheetAnswer = typeof SHEET_ANSWERS[number]
/** Where a feed key stood when it was made or read: sealed by the secret store, held for this run only, or a record this version cannot read. */
export const KEY_STANDING = ['sealed', 'session', 'unreadable'] as const
export type KeyStanding = typeof KEY_STANDING[number]
export const INDEX_SOURCES = ['kept', 'recovered'] as const
export type IndexSource = typeof INDEX_SOURCES[number]

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

export class SwarmPublishStats {
  readonly #uploads = zero(UPLOAD_OUTCOMES)
  readonly #creates = zero(FEED_OUTCOMES)
  readonly #updates = zero(FEED_OUTCOMES)
  readonly #verdicts = zero(VERDICT_KINDS)
  readonly #sheet = zero(SHEET_ANSWERS)
  readonly #keys = zero(KEY_STANDING)
  readonly #indexes = zero(INDEX_SOURCES)

  constructor (private readonly log: (line: string) => void = () => {}) {}

  uploaded (outcome: UploadOutcome): void {
    this.#uploads[outcome] += 1
    this.log(`[swarm-publish] upload: ${outcome}`)
  }

  feedMade (outcome: FeedOutcome): void {
    this.#creates[outcome] += 1
    this.log(`[swarm-publish] feed create: ${outcome}`)
  }

  feedUpdated (outcome: FeedOutcome): void {
    this.#updates[outcome] += 1
    this.log(`[swarm-publish] feed update: ${outcome}`)
  }

  verdict (kind: SwarmVerdict): void {
    this.#verdicts[kind] += 1
  }

  sheetAnswer (answer: SwarmSheetAnswer): void {
    this.#sheet[answer] += 1
    this.log(`[swarm-publish] sheet: ${answer}`)
  }

  keyStood (standing: KeyStanding): void {
    this.#keys[standing] += 1
  }

  indexFound (source: IndexSource): void {
    this.#indexes[source] += 1
  }

  reading (): SwarmPublishingReading {
    return { uploads: { ...this.#uploads }, feedCreates: { ...this.#creates }, feedUpdates: { ...this.#updates }, verdicts: { ...this.#verdicts }, sheet: { ...this.#sheet }, keys: { ...this.#keys }, indexes: { ...this.#indexes } }
  }
}
