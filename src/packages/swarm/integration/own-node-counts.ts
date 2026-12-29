// What the page counts of the node the person named, for the report (CLAUDE.md Rule 19): how each check of its address ended, how each upload through it ended, what reading an answer back from it showed.
// Counts and closed words only: never an address, a token, a reference or a site. The page tells the browser's side the counts as flat numbers (`./own-node-wire.ts`), and the report section keeps the shape it
// had when the browser's side did the counting. Plain TypeScript for a Chromium page.
import type { ReadBack } from '../publisher/own-node/read-back.js'
import { CHECK_OUTCOMES } from '../publisher/own-node/words.js'
import type { CheckOutcome } from '../publisher/own-node/words.js'
import { READ_BACKS, UPLOAD_OUTCOMES, VERDICT_KINDS } from '../publisher/stats.js'
import type { SwarmVerdict, UploadOutcome } from '../publisher/stats.js'
import type { NodeKind } from '../publisher/ports.js'

/** `never` until a check was made. */
export type LastCheck = CheckOutcome | 'never'

export interface OwnNodeCountsReading {
  readonly lastCheck: LastCheck
  readonly checks: Readonly<Record<CheckOutcome, number>>
  /** Every upload the page made, by how it ended. */
  readonly uploads: Readonly<Record<UploadOutcome, number>>
  /** The uploads that went through the node the person named. */
  readonly ownUploads: Readonly<Record<UploadOutcome, number>>
  readonly readBacks: Readonly<Record<ReadBack, number>>
  /** What the package's own check of the files found, for the uploads that reached it. */
  readonly verdicts: Readonly<Record<SwarmVerdict, number>>
}

export interface OwnNodeCounts {
  checked: (outcome: CheckOutcome) => void
  readBack: (outcome: ReadBack) => void
  uploaded: (outcome: UploadOutcome, node: NodeKind) => void
  verdicted: (verdict: SwarmVerdict) => void
  reading: () => OwnNodeCountsReading
}

const zero = <K extends string>(keys: readonly K[]): Record<K, number> => Object.fromEntries(keys.map((key) => [key, 0])) as Record<K, number>

/** Counts that start at none, and tell `changed` after each one. */
export function createOwnNodeCounts (changed: () => void = () => {}): OwnNodeCounts {
  const checks = zero(CHECK_OUTCOMES)
  const uploads = zero(UPLOAD_OUTCOMES)
  const ownUploads = zero(UPLOAD_OUTCOMES)
  const readBacks = zero(READ_BACKS)
  const verdicts = zero(VERDICT_KINDS)
  let lastCheck: LastCheck = 'never'
  return {
    checked (outcome) { checks[outcome] += 1; lastCheck = outcome; changed() },
    readBack (outcome) { readBacks[outcome] += 1; changed() },
    uploaded (outcome, node) {
      uploads[outcome] += 1
      if (node === 'own') ownUploads[outcome] += 1
      changed()
    },
    verdicted (verdict) { verdicts[verdict] += 1; changed() },
    reading: () => ({ lastCheck, checks: { ...checks }, uploads: { ...uploads }, ownUploads: { ...ownUploads }, readBacks: { ...readBacks }, verdicts: { ...verdicts } })
  }
}
