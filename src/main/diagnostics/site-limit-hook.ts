// How a report reads what became of the question a site's spent daily limit puts to the person, without importing the standards folder:
// `src/main/standards/site-limit/` fills the reader once, when the question is installed. Before that, and in a unit test, nothing was asked.
// Counts only: a site, a code, a number or a tab has no place in a report.

/**
 * `shown`: questions drawn. `kept`, `raised`, `settings`, `closed`: how each ended, where `kept` counts Keep the limit and an Escape, `settings` a press of the
 * link to Settings (the question stays open), and `closed` a question no one answered: its tab closed or went to another page, or no call waited on it any
 * more. `notApplied`: a raise the change refused. `wentOn`: calls that went on to a provider after a raise.
 */
export const SITE_LIMIT_COUNTS = ['shown', 'kept', 'raised', 'settings', 'closed', 'notApplied', 'wentOn'] as const

export type SiteLimitCount = typeof SITE_LIMIT_COUNTS[number]

export type SiteLimitCounts = Readonly<Record<SiteLimitCount, number>>

const NONE: SiteLimitCounts = Object.fromEntries(SITE_LIMIT_COUNTS.map((count) => [count, 0])) as SiteLimitCounts

let reader: () => SiteLimitCounts = () => NONE

export function setSiteLimitReader (next: typeof reader): void {
  reader = next
}

/** The counts as of now, for the `browser` block of a report. It never throws: a report that cannot read them is still a report. */
export function siteLimitReading (): SiteLimitCounts {
  try {
    return reader()
  } catch {
    return NONE
  }
}

/** The reading restated count by count: a reader that knows more cannot put it in a report. */
export function siteLimitStated (reading: SiteLimitCounts): SiteLimitCounts {
  return Object.fromEntries(SITE_LIMIT_COUNTS.map((count) => [count, reading[count]])) as SiteLimitCounts
}
