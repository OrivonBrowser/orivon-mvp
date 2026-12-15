// The Swarm package's section of the bug report (`packages.swarm`): where the node's key stands, whether a key of an earlier version is still kept in plain hex, how the node's calls for the chain ended, how each
// transaction it sent was decided, how the feeds it made and updated ended, and the state of the best batch it lists. Counts and fixed words only: no address, key, password, reference or amount. The plain key and the batch are read from the browser's side of
// the node (`sources`); the key's state and the chain's counts are told by the node's page as it makes them (`../integration/chain-report.ts`, taken through the door the host is lent). The counts are those of every
// run of the node and of every load of its page since the browser started: a page that loads again counts from none, so the counts held when a report names a new load are kept as a base and the new load's added to
// them. Every key and word the section may hold is declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`). Not tied to Electron.
import { registerReportSection, SECTION_LIMITS } from '../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../main/diagnostics/package-sections.js'
import { API_PORT_WORDS } from '../../../main/verifier/page-node.js'
import type { ApiPortWord } from '../../../main/verifier/page-node.js'
import type { BatchState } from '../node-protocol/storage-plan.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, NODE_KEY_STATES, partOfReport } from '../integration/chain-report.js'
import type { NodeKeyState } from '../integration/chain-report.js'
import { feedCountsOfReport, FEED_KINDS } from '../integration/feed-report.js'
import type { FeedCounts, FeedKind } from '../integration/feed-report.js'
import { REFUSALS } from '../integration/node-broadcast-gate.js'
import type { OwnNodeCountsReading } from '../integration/own-node-counts.js'
import { CHECK_OUTCOMES } from '../publisher/own-node/words.js'
import { FEED_OUTCOMES, READ_BACKS, UPLOAD_OUTCOMES, VERDICT_KINDS } from '../publisher/stats.js'
import type { FeedOutcome } from '../publisher/stats.js'

/** Where the node's key stands: what the node's page told of its last start (`kept`: sealed by the system's secret store, `session`: this run only, nothing could seal it), or `unused` while no start has told yet. */
const KEY_STATES = [...NODE_KEY_STATES, 'unused'] as const

/** Every state a batch is reported in; the record makes a state added to the type one this list must name. */
const BATCH_STATES: Readonly<Record<BatchState, true>> = { usable: true, 'nearly-full': true, 'nearly-expired': true, waiting: true, full: true, rejected: true, expired: true, none: true }

/** The page's counts of the node the person named and of its uploads, each a group of the section: how each check, upload, upload through that node, read-back and check of the files ended. */
const OWN_NODE_GROUPS = ['checks', 'uploads', 'ownUploads', 'readBacks', 'verdicts'] as const

/** Every key and every word the section may hold. */
export const SECTION_WORDS: readonly string[] = [...new Set([
  'earlierFeeds', 'dropped', 'failed', 'key', 'plainLeft', 'chainCalls', 'broadcasts', 'allowed', 'refused', 'storage', 'batch', 'feedCreates', 'feedUpdates', 'chosen', 'lastCheck', 'builtin', 'own', 'never', 'apiPort', ...API_PORT_WORDS, ...OWN_NODE_GROUPS,
  ...KEY_STATES, ...CHECK_OUTCOMES, ...UPLOAD_OUTCOMES, ...READ_BACKS, ...VERDICT_KINDS, ...Object.keys(BATCH_STATES), ...CHAIN_NAMES, ...CHAIN_OUTCOMES, ...REFUSALS, ...FEED_OUTCOMES
])]

/** The section's key for each kind of feed count. */
const FEED_KEY: Readonly<Record<FeedKind, string>> = { create: 'feedCreates', update: 'feedUpdates' }

/** What this side of the node holds and the section states. */
export interface SectionSources {
  readonly plainLeft: () => boolean
  readonly batch: () => string
  /** What the page last counted of its uploads and of the node the person named (`../integration/own-node-wire.ts`); none while it has told none. */
  readonly counts?: () => OwnNodeCountsReading | undefined
  /** Which node publishes: `builtin` or `own`. */
  readonly chosen?: () => string
  /** What the Deletes and removals of this run did to the records an earlier version kept for a principal they ended: how many they dropped, and how many could not drop them all. */
  readonly earlierFeeds?: () => { readonly dropped: number, readonly failed: number }
  /** Where the node's API port stands at the broker: the node's page holds it, another integration's page does (so the node cannot start), or no integration's page does (`not-held`, which leaves a program outside the browser possible). None while the broker is not up. */
  readonly apiPort?: () => ApiPortWord | undefined
}

/** What `read` says, or none when it is not given or throws: a report is made all the same. */
function readOrNone<T> (read: (() => T) | undefined): T | undefined {
  try {
    return read?.()
  } catch {
    return undefined
  }
}

/** The functions the node's page counts that fitting never drops: a transaction sent, and a call the node was refused, are the rarest and the ones a report is read for. */
const KEPT_CALLS: readonly string[] = ['sendRawTransaction', 'other']

export interface SwarmSection {
  /** Registers the section under `name`. */
  readonly install: (name: string) => boolean
  /** Takes what a report of the node's page holds, when it is one of its chain or its key. */
  readonly take: (report: Readonly<Record<string, string | number | boolean>>) => void
  /** The section as it stands now. */
  readonly read: () => ReportSection
}

type Calls = Record<string, Record<string, number>>

/** What the node counted: its calls by function and outcome, the transactions its gate passed, and those it refused by reason. */
interface Counts {
  calls: Calls
  allowed: number
  refused: Record<string, number>
}

const none = (): Counts => ({ calls: {}, allowed: 0, refused: {} })
const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)
const merged = (a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): Record<string, number> => {
  const sum: Record<string, number> = { ...a }
  for (const [word, count] of Object.entries(b)) sum[word] = plus(sum[word] ?? 0, count)
  return sum
}

/** `base` and `now` counted together, as a copy. */
function together (base: Counts, now: Counts): Counts {
  const calls: Calls = {}
  for (const fn of new Set([...Object.keys(base.calls), ...Object.keys(now.calls)])) calls[fn] = merged(base.calls[fn] ?? {}, now.calls[fn] ?? {})
  return { calls, allowed: plus(base.allowed, now.allowed), refused: merged(base.refused, now.refused) }
}

/** The groups dropped once no call of the chain is left to drop, first to last: what the node the person named checked, uploaded and read back, then the feeds. */
const DROP_ORDER: readonly string[] = ['verdicts', 'readBacks', 'checks', 'ownUploads', 'uploads', 'feedCreates', 'feedUpdates']

/** The keys of `value` at every level, as the report counts them against `SECTION_LIMITS.keys`. */
const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0

type Counted = Record<string, number>

/**
 * The section, with what it holds dropped until it fits the keys and the bytes a section may hold: a section over a limit is left out whole, and a report that says nothing of the node is worse than one that
 * says nothing of its rarest count. The chain's calls go first, fewest first, but a transaction sent and a call refused (`KEPT_CALLS`) stay; then the groups of `DROP_ORDER`, one whole group at a time.
 */
function fitted (calls: Calls, groups: Record<string, Counted>, build: (calls: Calls, groups: Record<string, Counted>) => ReportSection): ReportSection {
  const total = (outcomes: Record<string, number>): number => Object.values(outcomes).reduce((sum, count) => sum + count, 0)
  const fits = (section: ReportSection): boolean => keysIn(section) <= SECTION_LIMITS.keys && Buffer.byteLength(JSON.stringify(section)) <= SECTION_LIMITS.bytes
  for (;;) {
    const section = build(calls, groups)
    if (fits(section)) return section
    const rarest = Object.entries(calls).filter(([fn]) => !KEPT_CALLS.includes(fn)).sort(([fnA, a], [fnB, b]) => total(a) - total(b) || (fnA < fnB ? -1 : 1))[0]
    const group = DROP_ORDER.find((name) => name in groups)
    if (rarest !== undefined) delete calls[rarest[0]]
    else if (group !== undefined) delete groups[group]
    else return section
  }
}

type FeedSum = Record<FeedKind, Partial<Record<FeedOutcome, number>>>

/** The groups of `reading` that counted anything, each by outcome with the outcomes that happened. */
function ownNodeGroups (reading: OwnNodeCountsReading | undefined): Record<string, Counted> {
  const out: Record<string, Counted> = {}
  if (reading === undefined) return out
  for (const group of OWN_NODE_GROUPS) {
    const counted = Object.entries(reading[group]).filter(([, count]) => Number.isSafeInteger(count) && count > 0)
    if (counted.length > 0) out[group] = Object.fromEntries(counted)
  }
  return out
}

/** What every load of the page counted of its feeds, added up by kind and outcome. */
function feedSum (loads: Iterable<FeedCounts>): FeedSum {
  const sum: FeedSum = { create: {}, update: {} }
  for (const counted of loads) for (const kind of FEED_KINDS) for (const outcome of FEED_OUTCOMES) {
    const count = counted[kind][outcome]
    if (count !== undefined) sum[kind][outcome] = plus(sum[kind][outcome] ?? 0, count)
  }
  return sum
}

export function createSwarmSection (sources: SectionSources): SwarmSection {
  /** What the loads of the node's page before the one that last reported counted, and what that one counted. */
  let before = none()
  let now = none()
  /** The load of the page that `now` is from; none until a report names one. */
  let load: number | undefined
  let key: NodeKeyState | 'unused' = 'unused'
  /** What the loads of the page before the one that last told its feeds counted, added up by kind and outcome, what that one counted, and its stamp (none for a report with no stamp). */
  let feedsBefore: FeedSum = { create: {}, update: {} }
  let feedsNow: FeedCounts = feedsBefore
  let feedLoad: number | undefined

  const read = (): ReportSection => {
    const counts = together(before, now)
    const feeds = feedSum([feedsBefore, feedsNow])
    const reading = sources.counts?.()
    const chosen = sources.chosen?.()
    // The node chosen is stated while it is the person's own, and once the page has counted anything: a session in which the node never ran says nothing of it.
    const named = chosen === 'own' || (chosen === 'builtin' && reading !== undefined) ? { chosen } : {}
    const groups: Record<string, Counted> = {
      ...Object.fromEntries(FEED_KINDS.filter((kind) => Object.keys(feeds[kind]).length > 0).map((kind) => [FEED_KEY[kind], feeds[kind]])),
      ...ownNodeGroups(reading)
    }
    const earlier = sources.earlierFeeds?.()
    const forgotten = earlier === undefined ? [] : Object.entries(earlier).filter(([, count]) => count > 0)
    const apiPort = readOrNone(sources.apiPort)
    const build = (calls: Calls, kept: Record<string, Counted>): ReportSection => ({
      key,
      ...(apiPort === undefined ? {} : { apiPort }),
      plainLeft: sources.plainLeft(),
      chainCalls: calls,
      broadcasts: { allowed: counts.allowed, refused: counts.refused },
      storage: { batch: sources.batch() },
      ...named,
      ...(reading === undefined ? {} : { lastCheck: reading.lastCheck }),
      ...(forgotten.length === 0 ? {} : { earlierFeeds: Object.fromEntries(forgotten) }),
      ...kept
    })
    return fitted(counts.calls, groups, build)
  }

  return {
    install: (name) => registerReportSection(name, read, SECTION_WORDS),
    take (report) {
      const fed = feedCountsOfReport(report)
      if (fed !== undefined) {
        if (fed.page !== feedLoad) {
          feedsBefore = feedSum([feedsBefore, feedsNow])
          feedLoad = fed.page
        }
        feedsNow = fed.counts
        return
      }
      const part = partOfReport(report)
      if (part === undefined) return
      if (part.kind === 'key') {
        key = part.state
        return
      }
      if (part.page !== load) {
        before = together(before, now)
        now = none()
        load = part.page
      }
      if (part.kind === 'calls') {
        if (Object.keys(part.outcomes).length === 0) delete now.calls[part.fn]
        else now.calls[part.fn] = { ...part.outcomes }
      } else {
        now.allowed = part.allowed
        now.refused = { ...part.refused }
      }
    },
    read
  }
}
