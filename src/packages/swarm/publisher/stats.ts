// What the report says of publishing to Swarm: how uploads, feed makings and feed updates ended, what the check before publishing and the person
// answered, and how the feed keys are kept. Counts and fixed words only: a content id, a reference, a feed's owner or topic, a label or a batch id has
// no place here, in the log line each outcome writes or in the report.

import { CHECK_OUTCOMES } from './own-node/words.js'
import type { CheckOutcome } from './own-node/words.js'
import type { ReadBack } from './own-node/read-back.js'
import type { NodeKind } from './ports.js'
import type { OwnNodeCountsReading } from '../integration/own-node-counts.js'

/**
 * How an upload ended: `paused-then-done` is one that stalled on the network's credit and finished anyway, `check-refused` one the package's own check of the files stopped (what it found is
 * counted under the verdicts), `no-batch` one with no storage of room to put the files on. The person's yes is the browser's gate, which counts its own answers.
 */
export const UPLOAD_OUTCOMES = ['done', 'paused-then-done', 'failed', 'check-refused', 'no-batch', 'invalid', 'unavailable', 'stopped'] as const
export type UploadOutcome = typeof UPLOAD_OUTCOMES[number]
/** How a feed making or update ended: `bounded` is one past what a site may spend or have, `refused` one the browser's own limit on its calls stopped, which the same call passes once it has gone quiet. */
export const FEED_OUTCOMES = ['done', 'again', 'failed', 'no-batch', 'invalid', 'unavailable', 'unreadable', 'stopped', 'bounded', 'refused'] as const
export type FeedOutcome = typeof FEED_OUTCOMES[number]
export const VERDICT_KINDS = ['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned'] as const
export type SwarmVerdict = typeof VERDICT_KINDS[number]
export const SHEET_ANSWERS = ['asked', 'publish', 'not-now', 'remembered', 'switched-off', 'previewed'] as const
export type SwarmSheetAnswer = typeof SHEET_ANSWERS[number]
/** Where a feed key stood when it was made or read: sealed by the secret store, held for this run only, a record this version cannot read, or an earlier version's key left in its own file because the page held another key for that feed. */
export const KEY_STANDING = ['sealed', 'session', 'unreadable', 'left'] as const
export type KeyStanding = typeof KEY_STANDING[number]
export const INDEX_SOURCES = ['kept', 'recovered'] as const
export type IndexSource = typeof INDEX_SOURCES[number]

export const READ_BACKS = ['verified', 'unchecked', 'mismatch', 'unreadable'] as const satisfies readonly ReadBack[]
/** The last check of the node the person named: `never` until one was made. */
export type LastCheck = CheckOutcome | 'never'

/** What the Swarm node's page counted of publishing in this run: counts and fixed words only, never a content id, a reference, a feed's owner or topic, a label or a batch. */
export interface SwarmPublishingReading {
  /** Uploads by how each ended: done, paused then done, failed, refused by the check, or no batch. */
  readonly uploads: Readonly<Record<string, number>>
  readonly feedCreates: Readonly<Record<string, number>>
  readonly feedUpdates: Readonly<Record<string, number>>
  /** The verdicts of the check before publishing by kind, for the uploads that reached it. */
  readonly verdicts: Readonly<Record<string, number>>
  /** What the person answered to the sheet that asks for their yes, and the yes kept from before. */
  readonly sheet: Readonly<Record<string, number>>
  /** Feed keys by where they stood: sealed by the secret store, kept for this run only, or a record this version cannot read. */
  readonly keys: Readonly<Record<string, number>>
  /** Where the index of a feed update came from: kept state, or read back from the network after state was lost. */
  readonly indexes: Readonly<Record<string, number>>
  /** The node the person named, if any: which node publishes, how its last check ended and what went through it. Never its address or its token. */
  readonly ownNode: OwnNodeReading
}

export interface OwnNodeReading {
  /** `builtin` or `own`. */
  readonly chosen: string
  /** `never` until a check was made, else how the last one ended. */
  readonly lastCheck: string
  readonly checks: Readonly<Record<string, number>>
  /** The uploads and feed makings and updates that went through the node the person named, by how each ended. */
  readonly uploads: Readonly<Record<string, number>>
  readonly feedCreates: Readonly<Record<string, number>>
  readonly feedUpdates: Readonly<Record<string, number>>
  /** What reading an upload or a feed's manifest back from the node showed. */
  readonly readBacks: Readonly<Record<string, number>>
}

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

export class SwarmPublishStats {
  readonly #uploads = zero(UPLOAD_OUTCOMES)
  readonly #creates = zero(FEED_OUTCOMES)
  readonly #updates = zero(FEED_OUTCOMES)
  readonly #verdicts = zero(VERDICT_KINDS)
  readonly #sheet = zero(SHEET_ANSWERS)
  readonly #keys = zero(KEY_STANDING)
  readonly #indexes = zero(INDEX_SOURCES)
  readonly #ownUploads = zero(UPLOAD_OUTCOMES)
  readonly #ownCreates = zero(FEED_OUTCOMES)
  readonly #ownUpdates = zero(FEED_OUTCOMES)
  readonly #readBacks = zero(READ_BACKS)
  readonly #checks = zero(CHECK_OUTCOMES)
  #lastCheck: LastCheck = 'never'

  /**
   * `page` is what the Swarm node's page counted of the node the person named and of the uploads it made (`../integration/own-node-counts.ts`): the checks, the uploads and the
   * read-backs go through that page, so the report adds its counts to those counted here. `fed` is called after each feed making or update, so the page can tell its counts.
   */
  constructor (private readonly log: (line: string) => void = () => {}, private readonly chosen: () => NodeKind = () => 'builtin', private readonly page: () => OwnNodeCountsReading | undefined = () => undefined, private readonly fed: () => void = () => {}) {}

  /** The counts of every upload count here; those through the node the person named count again apart, so a report can tell the two nodes' outcomes apart. */
  uploaded (outcome: UploadOutcome, node: NodeKind = 'builtin'): void {
    this.#uploads[outcome] += 1
    if (node === 'own') this.#ownUploads[outcome] += 1
    this.log(`[swarm-publish] upload: ${outcome}${node === 'own' ? ' (own node)' : ''}`)
  }

  feedMade (outcome: FeedOutcome, node: NodeKind = 'builtin'): void {
    this.#creates[outcome] += 1
    if (node === 'own') this.#ownCreates[outcome] += 1
    this.log(`[swarm-publish] feed create: ${outcome}${node === 'own' ? ' (own node)' : ''}`)
    this.fed()
  }

  feedUpdated (outcome: FeedOutcome, node: NodeKind = 'builtin'): void {
    this.#updates[outcome] += 1
    if (node === 'own') this.#ownUpdates[outcome] += 1
    this.log(`[swarm-publish] feed update: ${outcome}${node === 'own' ? ' (own node)' : ''}`)
    this.fed()
  }

  /** What reading an answer of the node the person named back from it showed. */
  readBack (outcome: ReadBack): void {
    this.#readBacks[outcome] += 1
    this.log(`[swarm-publish] read back: ${outcome}`)
  }

  /** How a check of the node the person named ended. */
  checked (outcome: CheckOutcome): void {
    this.#checks[outcome] += 1
    this.#lastCheck = outcome
    this.log(`[swarm-publish] own node check: ${outcome}`)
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
    const page = this.page()
    const added = <K extends string>(here: Record<K, number>, there: Readonly<Record<K, number>> | undefined): Record<K, number> => Object.fromEntries(Object.entries(here).map(([key, count]) => [key, (count as number) + (there?.[key as K] ?? 0)])) as Record<K, number>
    return {
      uploads: added(this.#uploads, page?.uploads),
      feedCreates: { ...this.#creates },
      feedUpdates: { ...this.#updates },
      verdicts: added(this.#verdicts, page?.verdicts),
      sheet: { ...this.#sheet },
      keys: { ...this.#keys },
      indexes: { ...this.#indexes },
      ownNode: { chosen: this.chosen(), lastCheck: this.#lastCheck === 'never' ? page?.lastCheck ?? 'never' : this.#lastCheck, checks: added(this.#checks, page?.checks), uploads: added(this.#ownUploads, page?.ownUploads), feedCreates: { ...this.#ownCreates }, feedUpdates: { ...this.#ownUpdates }, readBacks: added(this.#readBacks, page?.readBacks) }
    }
  }
}
