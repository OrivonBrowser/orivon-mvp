// The IPFS package's section of the bug report (`packages.ipfs`): how the node's page ended the calls of the publish and address groups, where the node stands in being reached, how many names sites keep
// put again, what the node holds (`holds`: whether the page keeps it awake, how its keys are kept, the roots and names it keeps) and what the page still owes it (`owes`: the ended sites and the retired spaces not let go of yet). The page counts them and tells them as it makes them (`../../publish-report.ts`); this side adds up the loads of the page, which each count from none, and states the sum. Counts and fixed
// words only: no content id, label, name or site. Every key and word the section may hold is declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`).
// Not tied to Electron.
import { registerReportSection } from '../../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'
import { KEY_WORDS, PUBLISH_GROUPS, PUBLISH_OUTCOMES, REACH_WORDS, REASON_WORDS, isPublishReport, partOfPublishReport } from '../../publish-report.js'
import type { PublishGroup, PublishOutcome, PublishState } from '../../publish-report.js'

/** Every key and every word the section may hold. */
export const SECTION_WORDS: readonly string[] = ['reach', 'reason', 'kept', 'holds', 'any', 'roots', 'owes', 'sites', 'spaces', ...PUBLISH_GROUPS, ...PUBLISH_OUTCOMES, ...REACH_WORDS, ...REASON_WORDS, ...KEY_WORDS]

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
  /** The section as it stands now. */
  readonly read: () => ReportSection
  /** Called whenever the count of announces that ended well is larger than it was: the page tells nothing of what was announced, only that one more was. Returns the removal. */
  readonly onAnnounced: (listener: () => void) => () => void
}

export function createPublishSection (): PublishSection {
  /** What each load of the page counted, by the stamp it reports under (none for a report with no stamp): two loads that are live at once keep apart, so a report of one never adds the whole count of the other again. */
  const loads = new Map<number | undefined, Counted>()
  let state: PublishState = { reach: 'unknown', reason: 'none', kept: 0, held: false, keys: 'unknown', roots: 0, names: 0 }
  const listeners = new Set<() => void>()
  const announced = (): number => [...loads.values()].reduce((sum, counted) => plus(sum, counted.announces.ok ?? 0), 0)

  const read = (): ReportSection => {
    const counts = [...loads.values()].reduce(together, none())
    const { pendingSites, pendingSpaces } = state
    return {
      reach: state.reach,
      reason: state.reason,
      kept: state.kept,
      holds: { any: state.held, roots: state.roots, names: state.names, keys: state.keys },
      owes: { ...(pendingSites === undefined ? {} : { sites: pendingSites }), ...(pendingSpaces === undefined ? {} : { spaces: pendingSpaces }) },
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
      const was = announced()
      loads.set(part.page, { ...loads.get(part.page) ?? none(), [part.group]: { ...part.outcomes } })
      if (announced() > was) for (const listener of [...listeners]) listener()
      return true
    },
    read,
    onAnnounced: (listener) => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    }
  }
}
