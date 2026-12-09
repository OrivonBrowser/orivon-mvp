// What the report says of publishing to Swarm: how uploads, feed makings and feed updates ended, what the check before publishing and the person
// answered, and how the feed keys are kept. Counts and fixed words only: a content id, a reference, a feed's owner or topic, a label or a batch id has
// no place here, in the log line each outcome writes or in the report.

import type { SwarmPublishingReading } from '../../../main/diagnostics/publishing-stated.js'
import { CANCEL_KINDS, CHECK_OUTCOMES } from './own-node/words.js'
import type { CancelKind, CheckOutcome } from './own-node/words.js'
import type { ReadBack } from './own-node/read-back.js'
import type { NodeKind } from './ports.js'
import type { OwnNodeCountsReading } from '../integration/own-node-counts.js'

/** How an upload ended: `paused-then-done` is one that stalled on the network's credit and finished anyway. */
export const UPLOAD_OUTCOMES = ['done', 'paused-then-done', 'failed', 'gate-refused', 'declined', 'no-batch', 'invalid', 'unavailable', 'stopped'] as const
export type UploadOutcome = typeof UPLOAD_OUTCOMES[number]
/** How a feed making or update ended: `bounded` is one past what a site may spend or have, `declined` one the person said Not now to. */
export const FEED_OUTCOMES = ['done', 'again', 'failed', 'no-batch', 'invalid', 'unavailable', 'unreadable', 'stopped', 'bounded', 'declined'] as const
export type FeedOutcome = typeof FEED_OUTCOMES[number]
export const VERDICT_KINDS = ['ok', 'exclude', 'ask-agent', 'dismissed', 'unscanned'] as const
export type SwarmVerdict = typeof VERDICT_KINDS[number]
/** `target-asked` is the sheet that asks before a feed is pointed at a reference that was not uploaded from this computer. */
export const SHEET_ANSWERS = ['asked', 'publish', 'not-now', 'remembered', 'switched-off', 'previewed', 'notice', 'target-asked'] as const
export type SwarmSheetAnswer = typeof SHEET_ANSWERS[number]
/** Where a feed key stood when it was made or read: sealed by the secret store, held for this run only, or a record this version cannot read. */
export const KEY_STANDING = ['sealed', 'session', 'unreadable'] as const
export type KeyStanding = typeof KEY_STANDING[number]
export const INDEX_SOURCES = ['kept', 'recovered'] as const
export type IndexSource = typeof INDEX_SOURCES[number]

export const READ_BACKS = ['verified', 'unchecked', 'mismatch', 'unreadable'] as const satisfies readonly ReadBack[]
/** The last check of the node the person named: `never` until one was made. */
export type LastCheck = CheckOutcome | 'never'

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
  readonly #cancelled = zero(CANCEL_KINDS)
  #lastCheck: LastCheck = 'never'

  /**
   * `page` is what the Swarm node's page counted of the node the person named and of the uploads it made (`../integration/own-node-counts.ts`): the checks, the uploads and the
   * read-backs go through that page, so the report adds its counts to those counted here.
   */
  constructor (private readonly log: (line: string) => void = () => {}, private readonly chosen: () => NodeKind = () => 'builtin', private readonly page: () => OwnNodeCountsReading | undefined = () => undefined) {}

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
  }

  feedUpdated (outcome: FeedOutcome, node: NodeKind = 'builtin'): void {
    this.#updates[outcome] += 1
    if (node === 'own') this.#ownUpdates[outcome] += 1
    this.log(`[swarm-publish] feed update: ${outcome}${node === 'own' ? ' (own node)' : ''}`)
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

  /** A request to the node the person named, by its name, that was not made or whose answer was not read, for where the name connects. Its kind alone: never the address. */
  cancelled (kind: CancelKind): void {
    this.#cancelled[kind] += 1
    this.log(`[swarm-publish] own node cancelled: ${kind}`)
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
      verdicts: { ...this.#verdicts },
      sheet: { ...this.#sheet },
      keys: { ...this.#keys },
      indexes: { ...this.#indexes },
      ownNode: { chosen: this.chosen(), lastCheck: this.#lastCheck === 'never' ? page?.lastCheck ?? 'never' : this.#lastCheck, checks: added(this.#checks, page?.checks), uploads: added(this.#ownUploads, page?.ownUploads), feedCreates: { ...this.#ownCreates }, feedUpdates: { ...this.#ownUpdates }, readBacks: added(this.#readBacks, page?.readBacks), cancelled: { ...this.#cancelled } }
    }
  }
}
