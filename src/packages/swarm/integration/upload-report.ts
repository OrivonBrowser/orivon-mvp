// What the page tells the package's main side of its uploads, for the list on the package's page: the phase and the words of the newest few, with their sizes. Never a reference, an id or a
// site: the report is flat scalars, as the host's report door takes them (`MAX_REPORT_KEYS`, `MAX_REPORT_TEXT`).
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import type { JobView } from '../publisher/uploads.js'

export const REPORTED_UPLOADS = 5
export type UploadReport = Record<string, string | number>

/** The report of `views`: `upload.<n>.phase`, `.words`, `.bytes`, `.files` for each, newest first. */
export function reportOf (views: readonly JobView[]): UploadReport {
  const out: UploadReport = { uploads: Math.min(views.length, REPORTED_UPLOADS) }
  views.slice(0, REPORTED_UPLOADS).forEach((view, at) => {
    out[`upload.${String(at)}.phase`] = view.phase
    out[`upload.${String(at)}.words`] = view.words.slice(0, 200)
    out[`upload.${String(at)}.bytes`] = view.bytes
    out[`upload.${String(at)}.files`] = view.files
  })
  return out
}

/** The uploads a report holds, as the list reads them; anything that is not what `reportOf` writes is left out. */
export function viewsOf (report: Readonly<Record<string, string | number | boolean>>): JobView[] {
  const count = typeof report['uploads'] === 'number' ? Math.min(Math.floor(report['uploads']), REPORTED_UPLOADS) : 0
  const views: JobView[] = []
  for (let at = 0; at < count; at++) {
    const phase = report[`upload.${String(at)}.phase`]
    const words = report[`upload.${String(at)}.words`]
    const bytes = report[`upload.${String(at)}.bytes`]
    const files = report[`upload.${String(at)}.files`]
    if ((phase === 'sending' || phase === 'paused' || phase === 'done' || phase === 'failed') && typeof words === 'string' && typeof bytes === 'number' && typeof files === 'number') views.push({ phase, words, site: undefined, bytes, files })
  }
  return views
}

/** Sends the report to the browser's side; a report that cannot be sent is dropped, since the next change sends the whole again. */
export async function sendUploadReport (views: readonly JobView[], post: typeof fetch = fetch): Promise<void> {
  await post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: reportOf(views) }) }).catch(() => {})
}

/** How often an upload under way is looked at again: its phase moves with the clock, which no event of the job tells. */
export const REPORT_EVERY_MS = 3_000

/** Tells the browser's side again, while an upload is under way, when what the report holds has changed (an upload that went on past its time is shown as waiting). Returns what stops it. */
export function keepReporting (jobs: { readonly view: () => readonly JobView[] }, send: (views: readonly JobView[]) => Promise<void> = async (views) => { await sendUploadReport(views) }, everyMs = REPORT_EVERY_MS): () => void {
  let last = ''
  const timer = setInterval(() => {
    const views = jobs.view()
    if (!views.some((view) => view.phase === 'sending' || view.phase === 'paused')) { last = ''; return }
    const now = JSON.stringify(reportOf(views))
    if (now === last) return
    last = now
    send(views).catch((error: unknown) => { console.warn(`[swarm-node] the upload report could not be sent: ${error instanceof Error ? error.name : 'unknown'}`) })
  }, everyMs)
  return () => { clearInterval(timer) }
}
