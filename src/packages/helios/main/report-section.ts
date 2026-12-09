// The Helios package's section of the bug report: how the reads of logs over a range of blocks ended, for Ethereum and for Gnosis Chain (`logReads`), counts only. The package's page tells this side of each read
// as it ends (`../integration/log-read-report.ts`, taken through the door the host is lent), and a test build's stand-in node, which answers in the page's place, notes its reads here too, so a spec reads the
// same counts either way. Nothing a read asked is kept: no address, topic or range. Not tied to Electron.
import { integrationPrincipal } from '../../../broker/policy/principal.js'
import { registerReportSection } from '../../../main/diagnostics/package-sections.js'
import { lendHostReport } from '../../../main/integration-host/host-offer-hook.js'
import { HELIOS_DECLARATION_ID } from '../integration/declaration.js'
import { createLogReadCounts, LOG_READ_CHAINS, LOG_READ_OUTCOMES, logReadOfReport } from '../integration/log-read-counts.js'

/** Every key the section holds, and no word: it states counts only. */
const SECTION_WORDS: readonly string[] = ['logReads', ...LOG_READ_CHAINS, ...LOG_READ_OUTCOMES]

const counts = createLogReadCounts()

/** Notes how a read of logs ended in this run. The stand-in node of a test build calls it where the page would have told it. */
export const noteLogRead = counts.note

/** Registers the section under `name` and takes the reports of the page of the package at `origin`. */
export function installReportSection (name: string, origin: string): void {
  registerReportSection(name, () => ({ logReads: counts.read() }), SECTION_WORDS)
  const principal = integrationPrincipal(origin, HELIOS_DECLARATION_ID)
  if (principal === null) return
  lendHostReport(principal, (report) => {
    const read = logReadOfReport(report)
    if (read !== undefined) counts.note(read.chain, read.outcome)
  })
}
