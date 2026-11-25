// How the readings of publishing are restated for a report, field by field, so a reader that knows more cannot put it in one: the scan before
// publishing, announcing and naming on IPFS, keeping a folder at a pinning service, and uploading to Swarm. Counts and fixed words only, never a content id, a reference, a key or a name.
import { PUNCH_STATES } from '../../protocols/ipfs-node/reach.js'
import type { PunchState } from '../../protocols/ipfs-node/reach.js'
import type { PublishingReading, PublishScanReading } from './diagnostics-facts.js'

/** What the node says of punching a hole, as a report states it: the state and four counts, never an address or a relay's identity. */
export interface PunchReading {
  readonly state: PunchState
  /** The public relays the node knows, holds a place at, punched a hole through and failed to, by count. */
  readonly relaysKnown: number
  readonly relaysHeld: number
  readonly punched: number
  readonly failed: number
}

/** What a node that does not punch says. */
export const NO_PUNCH: PunchReading = { state: 'off', relaysKnown: 0, relaysHeld: 0, punched: 0, failed: 0 }

/** The node held for what it publishes, as a report states it: fixed words and whole counts, never a content id, a key, a name or a label. */
export interface KeepingReading {
  /** The person's switch for keeping published sites announced. */
  readonly announcing: 'on' | 'off'
  /** Where the secret that seals the node's keys stands: `kept` (the system's secret store), `session` (this run only) or `unused` (no start that publishes has asked yet). */
  readonly keyStorage: 'kept' | 'session' | 'unused'
  /** How the node said it keeps its keys the last time it answered, or `unknown` before it has. */
  readonly nodeKeys: 'sealed' | 'memory' | 'locked' | 'unknown'
  /** Whether a key an earlier version left unsealed was still in the node's cache when it last answered. */
  readonly plainLeft: boolean
  /** Whether the node is held running for what it publishes. */
  readonly held: boolean
  /** The roots it announces whose pin is still there, and the names whose root is, at the last answer. */
  readonly roots: number
  readonly names: number
  /** Its renewals since it started, by how each ended. */
  readonly republishes: { readonly ok: number, readonly 'no-peer': number, readonly failed: number, readonly skipped: number }
  /** `blocked`: a file this build cannot use is where the held state is recorded, and nothing is written over it. */
  readonly record: 'ok' | 'blocked'
  /** What it said of punching a hole at the last answer. */
  readonly punch: PunchReading
}

/** What the person's pinning service was asked in this run, as a report states it: counts and fixed words, never a content id, the service's address or the token. */
export interface PinningReading {
  /** Whether the person has a pinning service set. */
  readonly serviceSet: boolean
  /** Requests to keep a folder by how each ended. */
  readonly keeps: Readonly<Record<string, number>>
  readonly releases: Readonly<Record<string, number>>
  /** Folders read at the service by the state they showed. */
  readonly checks: Readonly<Record<string, number>>
  /** Connecting and forgetting a service by how each ended. */
  readonly setups: Readonly<Record<string, number>>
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
  /** The requests by the node's name that were not made or whose answer was not read, for where the name connected, by kind: connected inside, not told, or a proxy inside. */
  readonly cancelled: Readonly<Record<string, number>>
}

/** Who can open the sites, as a report states it: fixed words only. */
export interface ReachReading {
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

/** The words a report may use for what a Delete did, and the only keys of `PublishingReading.delete`. */
export const DELETE_WORDS = ['unprovided', 'unprovide-failed', 'dropped', 'kept-by-choice', 'not-reachable', 'failed', 'keyed', 'owed', 'record-blocked'] as const

/** A count that is a whole number a counter holds, or zero. */
const whole = (value: unknown): number => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : 0
const oneOf = <T extends string>(value: unknown, words: readonly T[], otherwise: T): T => words.includes(value as T) ? value as T : otherwise

/** What a Delete did, restated word by word and count by count: a key of the record that is not one of `DELETE_WORDS` is not carried into a report, whatever it holds. */
function deleteStated (deleted: PublishingReading['delete'] | undefined): PublishingReading['delete'] {
  const said: Partial<Record<string, unknown>> = typeof deleted === 'object' && deleted !== null ? deleted : {}
  return Object.fromEntries(DELETE_WORDS.map((word) => [word, whole(said[word])]))
}

/** The keeping reading restated word by word and count by count: a word or a count the type does not name is not carried into a report. */
function keepingStated (keeping: KeepingReading): KeepingReading {
  const again: Partial<Record<string, unknown>> = typeof keeping.republishes === 'object' && keeping.republishes !== null ? keeping.republishes : {}
  return {
    announcing: keeping.announcing === 'on' ? 'on' : 'off',
    keyStorage: oneOf(keeping.keyStorage, ['kept', 'session', 'unused'], 'unused'),
    nodeKeys: oneOf(keeping.nodeKeys, ['sealed', 'memory', 'locked', 'unknown'], 'unknown'),
    plainLeft: keeping.plainLeft === true,
    held: keeping.held === true,
    roots: whole(keeping.roots),
    names: whole(keeping.names),
    republishes: { ok: whole(again['ok']), 'no-peer': whole(again['no-peer']), failed: whole(again['failed']), skipped: whole(again['skipped']) },
    record: keeping.record === 'blocked' ? 'blocked' : 'ok',
    punch: punchStated(keeping.punch)
  }
}

/** The punch reading restated word by word and count by count: anything else the node said of it is not carried into a report. */
export function punchStated (punch: unknown): PunchReading {
  const said: Partial<Record<string, unknown>> = typeof punch === 'object' && punch !== null ? punch : {}
  return { state: oneOf(said['state'], PUNCH_STATES, 'off'), relaysKnown: whole(said['relaysKnown']), relaysHeld: whole(said['relaysHeld']), punched: whole(said['punched']), failed: whole(said['failed']) }
}

/** The reach reading restated word by word: a word the type does not name is not carried into a report. */
function reachStated (reach: ReachReading): ReachReading {
  return {
    portOpening: reach.portOpening === true,
    mapping: oneOf(reach.mapping, ['off', 'searching', 'mapped', 'none', 'not-public'], 'off'),
    reach: oneOf(reach.reach, ['direct', 'punch', 'relay', 'checking', 'unreachable', 'off', 'unknown'], 'unknown'),
    reason: oneOf(reach.reason, ['no-port-mapping', 'router-not-public', 'blocked', 'tunnel', 'symmetric-nat', 'no-public-relay', 'none'], 'none'),
    via: oneOf(reach.via, ['port', 'punch', 'none'], 'none'),
    fellBack: oneOf(reach.fellBack, ['symmetric-nat', 'no-public-relay', 'none'], 'none')
  }
}

/** The publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function publishingStated ({ relaySet, reach, announces, withdrawals, keys, names, lists, puts, kept, verdicts, sheet, keeping, delete: deleted, pinning }: PublishingReading): PublishingReading {
  return { relaySet, reach: reachStated(reach), announces: counted(announces), withdrawals: counted(withdrawals), keys: counted(keys), names: counted(names), lists: counted(lists), puts: counted(puts), kept: { names: whole(kept.names), sites: whole(kept.sites) }, verdicts: counted(verdicts), sheet: counted(sheet), keeping: keepingStated(keeping), delete: deleteStated(deleted), pinning: pinningStated(pinning) }
}

/** The Swarm publishing reading, restated field by field: a reader that knows more cannot put it in a report. */
export function swarmPublishingStated ({ uploads, feedCreates, feedUpdates, verdicts, sheet, keys, indexes, ownNode }: SwarmPublishingReading): SwarmPublishingReading {
  const { chosen, lastCheck, checks, uploads: ownUploads, feedCreates: ownCreates, feedUpdates: ownUpdates, readBacks, cancelled } = ownNode
  return {
    uploads: counted(uploads), feedCreates: counted(feedCreates), feedUpdates: counted(feedUpdates), verdicts: counted(verdicts), sheet: counted(sheet), keys: counted(keys), indexes: counted(indexes),
    ownNode: { chosen, lastCheck, checks: counted(checks), uploads: counted(ownUploads), feedCreates: counted(ownCreates), feedUpdates: counted(ownUpdates), readBacks: counted(readBacks), cancelled: counted(cancelled) }
  }
}

/** The pinning reading, restated field by field: a reader that knows more cannot put it in a report. */
function pinningStated ({ serviceSet, keeps, releases, checks, setups }: PinningReading): PinningReading {
  return { serviceSet, keeps: counted(keeps), releases: counted(releases), checks: counted(checks), setups: counted(setups) }
}
