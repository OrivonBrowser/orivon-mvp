// The IPFS package's section of the bug report (`packages.ipfs`): how the node's page ended the calls of the publish and address groups, where the node stands in being reached, how many names sites keep
// put again, what the node holds (`holds`: whether the page keeps it awake, how its keys are kept, the roots and names it keeps), what the page still owes it (`owes`: the ended sites and the retired spaces not let go of yet) and the way to reach this
// computer (`way`: whether a relay is set, whether the router's port may be asked for, where the router stands, how the node was started and why it was sent back from punching). The page counts them and tells them as it makes them (`../../publish-report.ts`, `../../node-report.ts`); this side adds up the loads of the page, which each count from none, and states the sum. Counts and fixed
// words only: no content id, label, name, site or relay address. Every key and word the section may hold is declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`).
// Not tied to Electron.
import { registerReportSection } from '../../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'
import { PUNCH_FAILURES } from '../../../../protocols/ipfs-node/reach.js'
import { MAPPING_WORDS, VIA_WORDS } from '../../node-report.js'
import type { NodeReachReport } from '../../node-report.js'
import { KEY_WORDS, PUBLISH_GROUPS, PUBLISH_OUTCOMES, REACH_WORDS, REASON_WORDS, isPublishReport, partOfPublishReport } from '../../publish-report.js'
import type { PublishGroup, PublishOutcome, PublishState } from '../../publish-report.js'

/** Every key and every word the section may hold. */
export const SECTION_WORDS: readonly string[] = ['reach', 'reason', 'kept', 'holds', 'any', 'roots', 'owes', 'sites', 'spaces', 'way', 'relay', 'port', 'mapping', 'via', 'fellBack', 'set', 'on', ...PUBLISH_GROUPS, ...PUBLISH_OUTCOMES, ...REACH_WORDS, ...REASON_WORDS, ...KEY_WORDS, ...MAPPING_WORDS, ...VIA_WORDS, ...PUNCH_FAILURES]

/** What the browser itself knows of the way to reach this computer: the page cannot say these two. */
export interface WaySources {
  /** Whether the person has named a relay the node publishes through. */
  readonly relaySet: () => boolean
  /** Whether the node's integration holds its router grant now: without it the router's port is no way to be reached. */
  readonly portOpens: () => boolean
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

const none = (): Counted => ({ announces: {}, withdrawals: {}, lists: {}, keys: {}, names: {}, puts: {} })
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
  let state: PublishState = { reach: 'unknown', reason: 'none', kept: 0, held: false, keys: 'unknown', roots: 0, names: 0 }
  let sources = NO_SOURCES
  let reach: Pick<NodeReachReport, 'mapping' | 'via' | 'fellBack'> = { mapping: { state: 'off' }, via: 'none', fellBack: 'none' }

  const read = (): ReportSection => {
    const counts = [...loads.values()].reduce(together, none())
    const { pendingSites, pendingSpaces } = state
    return {
      reach: state.reach,
      reason: state.reason,
      kept: state.kept,
      holds: { any: state.held, roots: state.roots, names: state.names, keys: state.keys },
      owes: { ...(pendingSites === undefined ? {} : { sites: pendingSites }), ...(pendingSpaces === undefined ? {} : { spaces: pendingSpaces }) },
      way: { relay: safely(sources.relaySet, false) ? 'set' : 'none', port: safely(sources.portOpens, false) ? 'on' : 'off', mapping: reach.mapping.state, via: reach.via, fellBack: reach.fellBack },
      ...counts
    }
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
      loads.set(part.page, { ...loads.get(part.page) ?? none(), [part.group]: { ...part.outcomes } })
      return true
    },
    reached: (now) => { reach = { mapping: now.mapping, via: now.via, fellBack: now.fellBack } },
    follow: (next) => { sources = next },
    read
  }
}
