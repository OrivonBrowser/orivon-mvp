// What the page counts of the feeds it made and updated, for the bug report (CLAUDE.md Rule 19): how each making and each update ended, by the closed words of `FEED_OUTCOMES`. Counts and closed
// words only: never an owner, a topic, a reference, a label or the id of a site. The page tells the browser's side its whole count as flat scalars through the host's report door (`MAX_REPORT_KEYS`),
// stamped with this load of the page, so a count that was lost is made up by the next and the browser's side adds up the loads of the page, which each count from none. Plain TypeScript for a Chromium page.
import { OFFER_REPORT } from '../../../integrations/host-offer-wire.js'
import { FEED_OUTCOMES } from '../publisher/stats.js'
import type { FeedOutcome } from '../publisher/stats.js'
import { pageLoad } from './chain-report.js'

export const FEED_KINDS = ['create', 'update'] as const
export type FeedKind = typeof FEED_KINDS[number]
export type FeedCounts = Readonly<Record<FeedKind, Readonly<Partial<Record<FeedOutcome, number>>>>>

/** The key whose presence marks a report as the feeds' counts. */
const MARK = 'feed.counts'
const PAGE = 'feed.page'

const whole = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0

/** The report of the counts: `feed.<kind>.<outcome>` for each that is not none, with the stamp of this load of the page. At most 2 + 2 * `FEED_OUTCOMES.length` keys. */
export function feedReportOf (creates: Readonly<Partial<Record<FeedOutcome, number>>>, updates: Readonly<Partial<Record<FeedOutcome, number>>>, load: number = pageLoad()): Record<string, number> {
  const out: Record<string, number> = { [MARK]: 1, [PAGE]: load }
  const put = (kind: FeedKind, counts: Readonly<Partial<Record<FeedOutcome, number>>>): void => { for (const outcome of FEED_OUTCOMES) { const count = counts[outcome]; if (whole(count)) out[`feed.${kind}.${outcome}`] = count } }
  put('create', creates)
  put('update', updates)
  return out
}

/** The counts a report holds and the load that counted them (none for a report that stamps nothing), or undefined when it is no feeds' report. A key that names no outcome, or whose value is no whole number above none, is left out. */
export function feedCountsOfReport (report: Readonly<Record<string, string | number | boolean>>): { readonly counts: FeedCounts, readonly page: number | undefined } | undefined {
  if (report[MARK] !== 1) return undefined
  const read = (kind: FeedKind): Partial<Record<FeedOutcome, number>> => Object.fromEntries(FEED_OUTCOMES.flatMap((outcome) => { const count = report[`feed.${kind}.${outcome}`]; return whole(count) ? [[outcome, count]] : [] }))
  const stamp = report[PAGE]
  return { counts: { create: read('create'), update: read('update') }, page: whole(stamp) ? stamp : undefined }
}

/** Tells the browser's side the counts, whole: one that is lost is made good by the next; a report that cannot be sent is dropped. */
export function tellFeedCounts (creates: Readonly<Partial<Record<FeedOutcome, number>>>, updates: Readonly<Partial<Record<FeedOutcome, number>>>, post: typeof fetch = fetch): void {
  post(OFFER_REPORT, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ report: feedReportOf(creates, updates) }) }).catch(() => {})
}
