// The IPFS package's second section of the bug report (`packages.ipfs-pinning`): whether the person's pinning service is set, as the pinning page last said it, and how its own `setup` calls ended. The page tells it
// as it goes (`../../pinning/pinning-report.ts`) through the door its host is lent. Apart from the node's section (`../node-report/publish-section.ts`) because that one's counts can take most of the keys a section may hold.
// Closed words and counts only: never an address, a token or a content id. Not tied to Electron.
import { registerReportSection } from '../../../../main/diagnostics/package-sections.js'
import type { ReportSection } from '../../../../main/diagnostics/package-sections.js'
import { SERVICE_WORDS, SETUP_OUTCOMES, isPinningReport, partOfPinningReport } from '../../pinning/pinning-report.js'
import type { PinningCounts } from '../../pinning/pinning-report.js'

/** Every key and every word the section may hold. */
export const PINNING_WORDS: readonly string[] = ['service', 'setups', ...SERVICE_WORDS, ...SETUP_OUTCOMES]

export interface PinningSection {
  /** Registers the section under `name`. */
  readonly install: (name: string) => boolean
  /** Takes what a report of the pinning page holds when it is one; whether it was one, a report whose words are not the closed ones included. */
  readonly take: (report: Readonly<Record<string, string | number | boolean>>) => boolean
  /** The section as it stands now. */
  readonly read: () => ReportSection
}

const plus = (a: number, b: number): number => Math.min(a + b, Number.MAX_SAFE_INTEGER)

export function createPinningSection (): PinningSection {
  /** What each load of the page counted, by the stamp it reports under (none for a report with no stamp): two loads that are live at once keep apart. */
  const loads = new Map<number | undefined, PinningCounts>()
  let set: boolean | undefined

  const read = (): ReportSection => {
    const sum: Record<string, number> = {}
    for (const counted of loads.values()) for (const outcome of SETUP_OUTCOMES) {
      const count = counted[outcome]
      if (count !== undefined) sum[outcome] = plus(sum[outcome] ?? 0, count)
    }
    return { service: set === undefined ? 'unknown' : set ? 'set' : 'none', setups: sum }
  }

  return {
    install: (name) => registerReportSection(name, read, PINNING_WORDS),
    take (report) {
      if (!isPinningReport(report)) return false
      const part = partOfPinningReport(report)
      if (part === undefined) return true
      set = part.set
      loads.set(part.page, part.counts)
      return true
    },
    read
  }
}
