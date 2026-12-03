// Lets an end-to-end spec read what announcing did and which answers the person gave, from Node code already in the process (Playwright's
// `evaluate()`): the counts a report states live in the announcer, which is not reachable from a page. Never wired to a page, an IPC channel or a
// preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevAnnouncer`.
import type { Announcer } from '../announce/announcer.js'
import type { AnnounceStats } from '../announce/stats.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevAnnouncer {
  readonly stats: AnnounceStats
  /** How many yes answers are kept. */
  readonly yesCount: () => number
}

declare global {
  var __orivonDevAnnouncer: DevAnnouncer | undefined
}

/** Puts the announcer's counts on `globalThis` in a build that carries the seam. */
export function exposeAnnouncerForTests (announcer: Announcer, stats: AnnounceStats): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevAnnouncer = { stats, yesCount: () => announcer.yes.size }
}
