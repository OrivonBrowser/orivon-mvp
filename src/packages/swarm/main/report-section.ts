// The Swarm package's section of the bug report (`packages.swarm`): where the node's key stands, whether a key of an earlier version is still kept in plain hex, how the node's calls for the chain ended, how each
// transaction it sent was decided, and the state of the best batch it lists. Counts and fixed words only: no address, key, password, reference or amount. The key and the batch are read from the browser's side of
// the node (`sources`); the chain's counts are told by the node's page as it makes them (`../integration/chain-report.ts`, taken through the door the host is lent). Every key and word the section may hold is
// declared, so one that is not is left out whole by the report (`src/main/diagnostics/package-sections.ts`). Not tied to Electron.
import { registerReportSection, SECTION_LIMITS } from '../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../main/diagnostics/package-sections.js'
import type { BatchState } from '../../../protocols/swarm-node/storage-plan.js'
import { CHAIN_NAMES, CHAIN_OUTCOMES, partOfReport } from '../integration/chain-report.js'
import { REFUSALS } from '../integration/node-broadcast-gate.js'

/** Where the node's key stands: `kept` (sealed by the system's secret store), `session` (this run only: nothing could seal it) or `unused` (no start has asked yet). */
const KEY_STATES = ['kept', 'session', 'unused'] as const

/** Every state a batch is reported in; the record makes a state added to the type one this list must name. */
const BATCH_STATES: Readonly<Record<BatchState, true>> = { usable: true, 'nearly-full': true, 'nearly-expired': true, waiting: true, full: true, rejected: true, expired: true, none: true }

/** Every key and every word the section may hold. */
export const SECTION_WORDS: readonly string[] = [
  'key', 'plainLeft', 'chainCalls', 'broadcasts', 'allowed', 'refused', 'storage', 'batch',
  ...KEY_STATES, ...Object.keys(BATCH_STATES), ...CHAIN_NAMES, ...CHAIN_OUTCOMES, ...REFUSALS
]

/** What this side of the node holds and the section states. */
export interface SectionSources {
  readonly key: () => typeof KEY_STATES[number]
  readonly plainLeft: () => boolean
  readonly batch: () => string
}

/** The keys every section holds whatever the node counted: its five, `allowed` and `refused` of the broadcasts, and `batch`. The calls and the reasons a transaction was refused come on top. */
const BASE_KEYS = 8

export interface SwarmSection {
  /** Registers the section under `name`. */
  readonly install: (name: string) => boolean
  /** Takes what a report of the node's page holds, when it is one of the chain's. */
  readonly take: (report: Readonly<Record<string, string | number | boolean>>) => void
  /** The section as it stands now. */
  readonly read: () => ReportSection
}

/**
 * The calls dropped, fewest first, until what is left fits the keys a section may hold: a section over the limit is left out whole, and a report that says nothing of the node is worse than one that
 * says nothing of its rarest call.
 */
function fitted (calls: Record<string, Record<string, number>>, rest: number): Record<string, Record<string, number>> {
  const keys = (): number => BASE_KEYS + rest + Object.values(calls).reduce((sum, outcomes) => sum + 1 + Object.keys(outcomes).length, 0)
  const total = (outcomes: Record<string, number>): number => Object.values(outcomes).reduce((sum, count) => sum + count, 0)
  while (keys() > SECTION_LIMITS.keys) {
    const rarest = Object.entries(calls).sort(([, a], [, b]) => total(a) - total(b))[0]
    if (rarest === undefined) break
    delete calls[rarest[0]]
  }
  return calls
}

export function createSwarmSection (sources: SectionSources): SwarmSection {
  const calls = new Map<string, Record<string, number>>()
  let allowed = 0
  let refused: Record<string, number> = {}

  const read = (): ReportSection => {
    const chainCalls = fitted(Object.fromEntries([...calls].map(([fn, outcomes]) => [fn, { ...outcomes }])), Object.keys(refused).length)
    return {
      key: sources.key(),
      plainLeft: sources.plainLeft(),
      chainCalls,
      broadcasts: { allowed, refused: { ...refused } },
      storage: { batch: sources.batch() }
    }
  }

  return {
    install: (name) => registerReportSection(name, read, SECTION_WORDS),
    take (report) {
      const part = partOfReport(report)
      if (part === undefined) return
      if (part.kind === 'calls') {
        if (Object.keys(part.outcomes).length === 0) calls.delete(part.fn)
        else calls.set(part.fn, { ...part.outcomes })
      } else {
        allowed = part.allowed
        refused = { ...part.refused }
      }
    },
    read
  }
}
