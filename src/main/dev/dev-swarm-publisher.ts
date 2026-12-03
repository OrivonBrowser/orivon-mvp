// Lets an end-to-end spec read what publishing to Swarm did and move the publisher's clock, from Node code already in the process (Playwright's
// `evaluate()`): the counts a report states live in the publisher, which is not reachable from a page, and an upload that stalls is a matter of
// minutes. Never wired to a page, an IPC channel or a preload, and compiled out of an ordinary build: the same flag and reasoning as ./dev-grant.ts.
// scripts/guards/dev-grant-absent.mjs looks for `__orivonDevSwarmPublisher`.
import type { FeedKeys } from '../swarm-publish/feed-keys.js'
import type { SwarmPublishStats } from '../swarm-publish/stats.js'
import type { UploadJobs } from '../swarm-publish/uploads.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

export interface DevSwarmPublisher {
  readonly stats: SwarmPublishStats
  readonly jobs: UploadJobs
  readonly feeds: FeedKeys
  /** Moves the publisher's clock on by `ms`, as if that time had passed. */
  readonly skew: (ms: number) => void
}

declare global {
  var __orivonDevSwarmPublisher: DevSwarmPublisher | undefined
}

let skewed = 0

/** How far a test has moved the clock; zero in an ordinary build. */
export const testClockSkewMs = (): number => skewed

/** Puts the publisher's parts on `globalThis` in a build that carries the seam. */
export function exposeSwarmPublisherForTests (parts: Pick<DevSwarmPublisher, 'stats' | 'jobs' | 'feeds'>): void {
  if (!SEAM_ENABLED) return
  globalThis.__orivonDevSwarmPublisher = { ...parts, skew: (ms) => { skewed += ms } }
}
