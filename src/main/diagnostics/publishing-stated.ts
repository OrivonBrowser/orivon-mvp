// How the readings of publishing are restated for a report, field by field, so a reader that knows more cannot put it in one: the scan before
// publishing, announcing and naming on IPFS, and uploading to Swarm. Counts and fixed words only, never a content id, a reference, a key or a name.
import type { PublishingReading, PublishScanReading } from './diagnostics-facts.js'

/** What publishing to Swarm did in this run, as a report states it: counts and fixed words only, never a content id, a reference, a feed's owner or topic, a label or a batch. */
export interface SwarmPublishingReading {
  /** Uploads by how each ended: done, paused then done, failed, refused by the check, declined, or no batch. */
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

const counted = (record: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(record).filter(([, count]) => Number.isFinite(count)))

/** The scan reading, restated field by field: a reader that knows more cannot put it in a report. */
export function publishScanStated ({ scans, files, bytes, clean, blocked, incomplete, notScanned, findings, answers }: PublishScanReading): PublishScanReading {
  return { scans, files, bytes, clean, blocked, incomplete, notScanned: counted(notScanned), findings: counted(findings), answers: counted(answers) }
}

/** The publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function publishingStated ({ relaySet, announces, withdrawals, keys, names, lists, verdicts, sheet }: PublishingReading): PublishingReading {
  return { relaySet, announces: counted(announces), withdrawals: counted(withdrawals), keys: counted(keys), names: counted(names), lists: counted(lists), verdicts: counted(verdicts), sheet: counted(sheet) }
}

/** The Swarm publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function swarmPublishingStated ({ uploads, feedCreates, feedUpdates, verdicts, sheet, keys, indexes, ownNode }: SwarmPublishingReading): SwarmPublishingReading {
  const { chosen, lastCheck, checks, uploads: ownUploads, feedCreates: ownCreates, feedUpdates: ownUpdates, readBacks } = ownNode
  return {
    uploads: counted(uploads), feedCreates: counted(feedCreates), feedUpdates: counted(feedUpdates), verdicts: counted(verdicts), sheet: counted(sheet), keys: counted(keys), indexes: counted(indexes),
    ownNode: { chosen, lastCheck, checks: counted(checks), uploads: counted(ownUploads), feedCreates: counted(ownCreates), feedUpdates: counted(ownUpdates), readBacks: counted(readBacks) }
  }
}
