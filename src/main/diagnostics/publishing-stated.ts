// How the readings of publishing are restated for a report, field by field, so a reader that knows more cannot put it in one: the scan before
// publishing, the way to reach this computer, keeping a folder at a pinning service, and uploading to Swarm. Counts and fixed words only, never a content id, a reference, a key or a name.
import type { PublishingReading, PublishScanReading } from './diagnostics-facts.js'

/** What the person's pinning service was asked in this run, as a report states it: counts and fixed words, never a content id, the service's address or the token. */
export interface PinningReading {
  /** Whether the person has a pinning service set. */
  readonly serviceSet: boolean
  /** Requests to keep a folder by how each ended. */
  readonly keeps: Readonly<Record<string, number>>
  readonly releases: Readonly<Record<string, number>>
  /** Folders read at the service by the state they showed. */
  readonly checks: Readonly<Record<string, number>>
}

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

/** What the browser knows of the way to reach this computer, as a report states it: fixed words only. Who can open the sites, and why not, is a package's own section of the report. */
export interface PortReading {
  readonly portOpening: boolean
  readonly mapping: 'off' | 'searching' | 'mapped' | 'none' | 'not-public'
  /** How the node was last started to be reached: on a port the router mapped, by punching a hole, or neither. */
  readonly via: 'port' | 'punch' | 'none'
  /** Why the node was sent back from punching a hole to listening on its port in this run: the node's own word, or `none`. */
  readonly fellBack: 'symmetric-nat' | 'no-public-relay' | 'none'
}

/** Who can open the sites, as the node's page says it: the way to reach this computer, the last reading of whether it is reached and, when not, why. */
export interface ReachReading extends PortReading {
  readonly portOpening: boolean
  readonly mapping: 'off' | 'searching' | 'mapped' | 'none' | 'not-public'
  readonly reach: 'direct' | 'punch' | 'relay' | 'checking' | 'unreachable' | 'off' | 'unknown'
  readonly reason: 'no-port-mapping' | 'router-not-public' | 'blocked' | 'tunnel' | 'symmetric-nat' | 'no-public-relay' | 'none'
  /** How the node was last started to be reached: on a port the router mapped, by punching a hole, or neither. */
  readonly via: 'port' | 'punch' | 'none'
  /** Why the node was sent back from punching a hole to listening on its port in this run: the node's own word, or `none`. */
  readonly fellBack: 'symmetric-nat' | 'no-public-relay' | 'none'
}

const counted = (record: Readonly<Record<string, number>>): Record<string, number> => Object.fromEntries(Object.entries(record).filter(([, count]) => Number.isFinite(count)))

/** The scan reading, restated field by field: a reader that knows more cannot put it in a report. */
export function publishScanStated ({ scans, files, bytes, clean, blocked, incomplete, notScanned, findings, answers }: PublishScanReading): PublishScanReading {
  return { scans, files, bytes, clean, blocked, incomplete, notScanned: counted(notScanned), findings: counted(findings), answers: counted(answers) }
}

const oneOf = <T extends string>(value: unknown, words: readonly T[], otherwise: T): T => words.includes(value as T) ? value as T : otherwise

/** The reach reading restated word by word: a word the type does not name is not carried into a report. */
function reachStated (reach: PortReading): PortReading {
  return {
    portOpening: reach.portOpening === true,
    mapping: oneOf(reach.mapping, ['off', 'searching', 'mapped', 'none', 'not-public'], 'off'),
    via: oneOf(reach.via, ['port', 'punch', 'none'], 'none'),
    fellBack: oneOf(reach.fellBack, ['symmetric-nat', 'no-public-relay', 'none'], 'none')
  }
}

/** The publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function publishingStated ({ relaySet, reach, pinning }: PublishingReading): PublishingReading {
  return { relaySet, reach: reachStated(reach), pinning: pinningStated(pinning) }
}

/** The Swarm publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function swarmPublishingStated ({ uploads, feedCreates, feedUpdates, verdicts, sheet, keys, indexes, ownNode }: SwarmPublishingReading): SwarmPublishingReading {
  const { chosen, lastCheck, checks, uploads: ownUploads, feedCreates: ownCreates, feedUpdates: ownUpdates, readBacks } = ownNode
  return {
    uploads: counted(uploads), feedCreates: counted(feedCreates), feedUpdates: counted(feedUpdates), verdicts: counted(verdicts), sheet: counted(sheet), keys: counted(keys), indexes: counted(indexes),
    ownNode: { chosen, lastCheck, checks: counted(checks), uploads: counted(ownUploads), feedCreates: counted(ownCreates), feedUpdates: counted(ownUpdates), readBacks: counted(readBacks) }
  }
}

/** The pinning reading, restated field by field: a reader that knows more cannot put it in a report. */
function pinningStated ({ serviceSet, keeps, releases, checks }: PinningReading): PinningReading {
  return { serviceSet, keeps: counted(keeps), releases: counted(releases), checks: counted(checks) }
}
