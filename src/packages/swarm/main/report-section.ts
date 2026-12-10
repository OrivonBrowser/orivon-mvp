// The Swarm package's section of the bug report (`packages.swarm`): where the node's key stands, whether a key of an earlier version is still kept in plain hex, how the node's calls for the chain ended, how each
// transaction it sent was decided, how the feeds it made and updated ended, and the state of the best batch it lists. Counts and fixed words only: no address, key, password, reference or amount. The plain key and the batch are read from the browser's side of
// the node (`sources`); the key's state and the chain's counts are told by the node's page as it makes them (`../integration/chain-report.ts`, taken through the door the host is lent). The counts are those of every
// run of the node and of every load of its page since the browser started: a page that loads again counts from none, so the counts held when a report names a new load are kept as a base and the new load's added to
// them. Every key and word the section may hold is declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`). Not tied to Electron.
import { registerReportSection, SECTION_LIMITS } from '../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../main/diagnostics/package-sections.js'
import type { BatchState } from '../../../protocols/swarm-node/storage-plan.js'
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
  'key', 'plainLeft', 'chainCalls', 'broadcasts', 'allowed', 'refused', 'storage', 'batch', 'feedCreates', 'feedUpdates', 'chosen', 'lastCheck', 'builtin', 'own', 'never', ...OWN_NODE_GROUPS,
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
}

/** The keys every section holds whatever the node counted: its five, `allowed` and `refused` of the broadcasts, and `batch`. The calls and the reasons a transaction was refused come on top. */
const BASE_KEYS = 8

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

/**
 * The calls dropped, fewest first, until what is left fits the keys and the bytes a section may hold: a section over the limit is left out whole, and a report that says nothing of the node is worse than one that
 * says nothing of its rarest call. A transaction sent and a call refused (`KEPT_CALLS`) stay whatever else goes.
 */
function fitted (calls: Calls, rest: number, tooBig: (calls: Calls) => boolean): Calls {
  const keys = (): number => BASE_KEYS + rest + Object.values(calls).reduce((sum, outcomes) => sum + 1 + Object.keys(outcomes).length, 0)
  const total = (outcomes: Record<string, number>): number => Object.values(outcomes).reduce((sum, count) => sum + count, 0)
  while (keys() > SECTION_LIMITS.keys || tooBig(calls)) {
    const rarest = Object.entries(calls).filter(([fn]) => !KEPT_CALLS.includes(fn)).sort(([fnA, a], [fnB, b]) => total(a) - total(b) || (fnA < fnB ? -1 : 1))[0]
    if (rarest === undefined) break
    delete calls[rarest[0]]
  }
  return calls
}

type FeedSum = Record<FeedKind, Partial<Record<FeedOutcome, number>>>

/** The groups of `reading` that counted anything, each by outcome with the outcomes that happened. */
function ownNodeGroups (reading: OwnNodeCountsReading | undefined): Record<string, Record<string, number>> {
  const out: Record<string, Record<string, number>> = {}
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
  /** What each load of the page counted of its feeds, by the stamp it reports under (none for a report with no stamp): two loads that are live at once keep apart. */
  const feedLoads = new Map<number | undefined, FeedCounts>()

  const read = (): ReportSection => {
    const counts = together(before, now)
    const feeds = feedSum(feedLoads.values())
    const told = FEED_KINDS.filter((kind) => Object.keys(feeds[kind]).length > 0)
    const reading = sources.counts?.()
    const groups = ownNodeGroups(reading)
    const chosen = sources.chosen?.()
    const own = { ...(chosen === 'builtin' || chosen === 'own' ? { chosen } : {}), ...(reading === undefined ? {} : { lastCheck: reading.lastCheck }), ...groups }
    const ownKeys = Object.entries(own).reduce((sum, [, value]) => sum + 1 + (typeof value === 'object' ? Object.keys(value).length : 0), 0)
    const build = (calls: Calls): ReportSection => ({
      key,
      plainLeft: sources.plainLeft(),
      chainCalls: calls,
      broadcasts: { allowed: counts.allowed, refused: counts.refused },
      storage: { batch: sources.batch() },
      ...Object.fromEntries(told.map((kind) => [FEED_KEY[kind], feeds[kind]])),
      ...own
    })
    const rest = Object.keys(counts.refused).length + told.reduce((sum, kind) => sum + 1 + Object.keys(feeds[kind]).length, 0) + ownKeys
    return build(fitted(counts.calls, rest, (calls) => Buffer.byteLength(JSON.stringify(build(calls))) > SECTION_LIMITS.bytes))
  }

  return {
    install: (name) => registerReportSection(name, read, SECTION_WORDS),
    take (report) {
      const fed = feedCountsOfReport(report)
      if (fed !== undefined) {
        feedLoads.set(fed.page, fed.counts)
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
