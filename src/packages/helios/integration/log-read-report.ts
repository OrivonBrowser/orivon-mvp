// How the page tells the browser's side of its package that a read of logs ended (`OFFER_REPORT`, which the package's main side takes: `../main/report-section.ts`). One report for each read, two closed words and
// nothing the read asked. It never throws and waits no longer than `REPORT_WAIT_MS`: a read is answered whatever became of its report, and a report the browser did not take is a read the counts miss.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { logReadReport } from './log-read-counts.js'
import type { NoteLogRead } from './log-read-counts.js'

/** The longest the page waits for the browser to take one report. */
export const REPORT_WAIT_MS = 2000

/** `NoteLogRead` for the page, over the page's own `fetch`. */
export function logReadReporter (ownFetch: (url: string, init: RequestInit) => Promise<unknown>): NoteLogRead {
  return async (chain, outcome) => {
    try {
      await ownFetch(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: logReadReport(chain, outcome) }), signal: AbortSignal.timeout(REPORT_WAIT_MS) })
    } catch {
      // The counts are for the report: a read is never failed for one that was not delivered.
    }
  }
}
