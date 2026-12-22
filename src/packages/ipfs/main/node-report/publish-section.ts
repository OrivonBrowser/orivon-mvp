// The IPFS package's section of the bug report (`packages.ipfs`): how the node's page ended the calls of the publish and address groups and the opening of copies of kept folders (`previews`), why it let copies go (`copies`), how many reads of a block, of the providers of a content id and of the signed record of a name it started, answered and failed by closed word (`reads`), where the node stands in being reached, how many names sites keep
// put again, what the node holds (`holds`: whether the page keeps it awake, how its keys are kept, the roots and names it keeps, the copies of folders it holds for sites to open), what the node is doing (`node`: `./node-state.ts`), what the page still owes it (`owes`: the ended sites and the retired spaces not let go of yet) and the way to reach this
// computer (`way`: whether a relay is set, whether the router's port may be asked for, where the router stands, how the node was started and why it was sent back from punching). The page counts them and tells them as it makes them (`../../publish-report.ts`, `../../node-report.ts`); this side adds up the loads of the page, which each count from none, and states the sum. Counts and fixed
// words only: no content id, label, name, site or relay address. Every key and word the section may hold is declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`).
// Not tied to Electron.
import { SECTION_LIMITS, registerReportSection } from '../../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'
import { API_PORT_WORDS } from '../../../../main/verifier/page-node.js'
import type { ApiPortWord } from '../../../../main/verifier/page-node.js'
import { PUNCH_FAILURES } from '../../node/reach.js'
import { MAPPING_WORDS, VIA_WORDS } from '../../node-report.js'
import type { NodeReachReport } from '../../node-report.js'
import type { LocalNodeState } from '../../../../protocols/local-node/protocol.js'
import { NODE_STATE_WORDS, nodeStateOf } from './node-state.js'
import { KEY_WORDS, PUBLISH_GROUPS, PUBLISH_OUTCOMES, READ_ENDINGS, READ_GROUPS, REACH_WORDS, REASON_WORDS, isPublishReport, partOfPublishReport } from '../../publish-report.js'
import type { PublishGroup, PublishOutcome, PublishState, ReadEnding, ReadGroup } from '../../publish-report.js'

/** Every key and every word the section may hold. */
export const SECTION_WORDS: readonly string[] = ['reach', 'reason', 'kept', 'holds', 'any', 'roots', 'owes', 'sites', 'spaces', 'way', 'relay', 'port', 'mapping', 'via', 'fellBack', 'set', 'on', 'reads', 'apiPort', ...API_PORT_WORDS, ...PUBLISH_GROUPS, ...PUBLISH_OUTCOMES, ...READ_GROUPS, ...READ_ENDINGS, ...REACH_WORDS, ...REASON_WORDS, ...KEY_WORDS, ...MAPPING_WORDS, ...VIA_WORDS, ...PUNCH_FAILURES, ...NODE_STATE_WORDS]

/** What the browser itself knows of the node and of the way to reach this computer, which the page cannot say. */
export interface WaySources {
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the node's integration holds its router grant now: without it the router's port is no way to be reached. */
  readonly portOpens: () => boolean
  /** Where the node's API port stands at the broker (`apiPort`), or none while the broker is not up: stated beside the way, so a node that cannot start because another integration holds its port is told apart from one that was not asked. */
  readonly apiPort?: () => ApiPortWord | undefined
  /** What the node is doing, as the browser keeps track of it (`../node-subsystem.ts`). */
  readonly node?: () => LocalNodeState | undefined
}

/** Until a package says, no relay is set and no port may be asked for. */
const NO_SOURCES: WaySources = { relaySet: () => false, portOpens: () => false }

/** Reads `read`, or `otherwise` when it throws: a report is made all the same. */
function safely<T> (read: () => T, otherwise: T): T {
  try {
    return read()
  } catch {
    return otherwise
  }
}

type Counted = Record<PublishGroup, Partial<Record<PublishOutcome, number>>>
type ReadCounted = Record<ReadGroup, Partial<Record<ReadEnding, number>>>

/** Keys and bytes of `value` as a section is counted (`SECTION_LIMITS`): every key at every level, and the text. */
const keysIn = (value: unknown): number => typeof value === 'object' && value !== null ? Object.values(value).reduce<number>((sum, entry) => sum + 1 + keysIn(entry), 0) : 0
const within = (section: Record<string, unknown>): boolean => keysIn(section) <= SECTION_LIMITS.keys && Buffer.byteLength(JSON.stringify(section)) <= SECTION_LIMITS.bytes

/** The groups of `counts` that counted something: a group nothing ended in is left out, so it takes no key. */
const groupsOf = <G extends string>(groups: readonly G[], counts: Record<G, object>): Partial<Record<G, object>> => Object.fromEntries(groups.filter((group) => Object.keys(counts[group]).length > 0).map((group) => [group, counts[group]])) as Partial<Record<G, object>>

/** The counts that are stated: the calls of the publish and address groups, and under `reads` the reads of the node, each only where something was counted. */
const stated = (counts: Counted, reads: ReadCounted): Record<string, unknown> => {
  const read = groupsOf(READ_GROUPS, reads)
  return { ...groupsOf(PUBLISH_GROUPS, counts), ...(Object.keys(read).length > 0 ? { reads: read } : {}) }
}

/**
 * `fixed` with the counts of `counts` and `reads` beside it, within the limits of a section: when a run counted more kinds of ending than a section has keys for, the counts with the fewest calls are left out, one at a time, so
 * the rest of the section (where the node stands, what it holds, the way to reach this computer) is stated whatever the calls were.
 */
function withinLimits (fixed: Record<string, unknown>, counts: Counted, reads: ReadCounted): Record<string, unknown> {
  const rare = [
    ...PUBLISH_GROUPS.flatMap((group) => PUBLISH_OUTCOMES.flatMap((outcome) => (counts[group][outcome] ?? 0) > 0 ? [{ kept: 'calls' as const, group, word: outcome as string, count: counts[group][outcome] as number }] : [])),
    ...READ_GROUPS.flatMap((group) => READ_ENDINGS.flatMap((ending) => (reads[group][ending] ?? 0) > 0 ? [{ kept: 'reads' as const, group, word: ending as string, count: reads[group][ending] as number }] : []))
  ].sort((a, b) => a.count - b.count)
  const keptCalls = together(none(), counts)
  const keptReads = readsTogether(noReads(), reads)
  for (const { kept, group, word } of rare) {
    if (within({ ...fixed, ...stated(keptCalls, keptReads) })) break
    if (kept === 'calls') delete (keptCalls as Record<string, Record<string, number>>)[group]![word]
    else delete (keptReads as Record<string, Record<string, number>>)[group]![word]
  }
  return { ...fixed, ...stated(keptCalls, keptReads) }
}

const none = (): Counted => ({ announces: {}, withdrawals: {}, lists: {}, keys: {}, names: {}, puts: {}, previews: {}, copies: {} })
const noReads = (): ReadCounted => ({ block: {}, providers: {}, nameRecord: {} })
const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)

/** `base` and `now` counted together, as a copy. */
function together (base: Counted, now: Counted): Counted {
  const sum = none()
  for (const group of PUBLISH_GROUPS) {
    for (const outcome of PUBLISH_OUTCOMES) {
      const count = plus(base[group][outcome] ?? 0, now[group][outcome] ?? 0)
      if (count > 0) sum[group][outcome] = count
    }
  }
  return sum
}

/** `base` and `now` of the reads counted together, as a copy. */
function readsTogether (base: ReadCounted, now: ReadCounted): ReadCounted {
  const sum = noReads()
  for (const group of READ_GROUPS) {
    for (const ending of READ_ENDINGS) {
      const count = plus(base[group][ending] ?? 0, now[group][ending] ?? 0)
      if (count > 0) sum[group][ending] = count
    }
  }
  return sum
}

export interface PublishSection {
  /** Registers the section under `name`. */
  readonly install: (name: string) => boolean
  /** Takes what a report of the node's page holds when it is one of publishing; whether it was one, a report of publishing whose words are not the closed ones included. */
  readonly take: (report: Readonly<Record<string, string | number | boolean>>) => boolean
  /** Takes how the node's page last said the node is reached. */
  readonly reached: (reach: Pick<NodeReachReport, 'mapping' | 'via' | 'fellBack'>) => void
  /** Reads the relay and the router's grant from `sources` from now on, in place of any read before. */
  readonly follow: (sources: WaySources) => void
  /** The section as it stands now. */
  readonly read: () => ReportSection
}

export function createPublishSection (): PublishSection {
  /** What each load of the page counted, by the stamp it reports under (none for a report with no stamp): two loads that are live at once keep apart, so a report of one never adds the whole count of the other again. */
  const loads = new Map<number | undefined, Counted>()
  /** The same, for the reads of the node. */
  const readLoads = new Map<number | undefined, ReadCounted>()
  let state: PublishState = { reach: 'unknown', reason: 'none', kept: 0, held: false, keys: 'unknown', roots: 0, names: 0 }
  let sources = NO_SOURCES
  let reach: Pick<NodeReachReport, 'mapping' | 'via' | 'fellBack'> = { mapping: { state: 'off' }, via: 'none', fellBack: 'none' }

  const read = (): ReportSection => {
    const counts = [...loads.values()].reduce(together, none())
    const reads = [...readLoads.values()].reduce(readsTogether, noReads())
    const { pendingSites, pendingSpaces, copies } = state
    const apiPort = sources.apiPort === undefined ? undefined : safely(sources.apiPort, undefined)
    const node = sources.node === undefined ? undefined : safely(sources.node, undefined)
    const fixed = {
      ...(node === undefined ? {} : { node: nodeStateOf(node) }),
      reach: state.reach,
      reason: state.reason,
      kept: state.kept,
      holds: { any: state.held, roots: state.roots, names: state.names, keys: state.keys, ...(copies === undefined ? {} : { copies }) },
      owes: { ...(pendingSites === undefined ? {} : { sites: pendingSites }), ...(pendingSpaces === undefined ? {} : { spaces: pendingSpaces }) },
      ...(apiPort === undefined ? {} : { apiPort }),
      way: { relay: safely(sources.relaySet, false) ? 'set' : 'none', port: safely(sources.portOpens, false) ? 'on' : 'off', mapping: reach.mapping.state, via: reach.via, fellBack: reach.fellBack }
    }
    return withinLimits(fixed, counts, reads) as ReportSection
  }

  return {
    install: (name) => registerReportSection(name, read, SECTION_WORDS),
    take (report) {
      if (!isPublishReport(report)) return false
      const part = partOfPublishReport(report)
      if (part === undefined) return true
      if (part.kind === 'state') {
        state = part.state
        return true
      }
      if (part.kind === 'reads') {
        readLoads.set(part.page, { ...readLoads.get(part.page) ?? noReads(), [part.group]: { ...part.endings } })
        return true
      }
      loads.set(part.page, { ...loads.get(part.page) ?? none(), [part.group]: { ...part.outcomes } })
      return true
    },
    reached: (now) => { reach = { mapping: now.mapping, via: now.via, fellBack: now.fellBack } },
    follow: (next) => { sources = next },
    read
  }
}
