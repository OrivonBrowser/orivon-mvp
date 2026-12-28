// Test builds only: ORIVON_TEST_REVOCATIONS_URL names a revocation list served on this computer, or is the fixed name itself for a spec
// whose fixtures answer that name, so the e2e suite fetches the list from a fixture and never from the real name. Gated on the compiled-in flag the developer grant uses, so an ordinary build
// carries none of it: scripts/guards/dev-grant-absent.mjs looks for the variable's name in the output.
import { REVOCATION_ADDRESS } from './revocation-feed.js'
import type { FeedSchedule } from './revocation-feed.js'

declare const __ORIVON_DEV_GRANT_ENABLED__: boolean | undefined
const SEAM_ENABLED = typeof __ORIVON_DEV_GRANT_ENABLED__ !== 'undefined' && __ORIVON_DEV_GRANT_ENABLED__ === true

const LOOPBACK_HTTP = /^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):\d+\//

/** A test asks within a second, and again each second, so a spec sees a list change while the browser runs. */
const TEST_SCHEDULE: Partial<FeedSchedule> = { answeredEveryMs: 0, retryAfterMs: 500, startDelayMs: 300, tickMs: 500 }

export interface RevocationSource {
  readonly address: string
  readonly schedule?: Partial<FeedSchedule>
}

/**
 * Where this run asks for the revocation list, and how often. An ordinary build asks the fixed name on the usual schedule. A test
 * build asks only the loopback address it was told of, or the fixed name when it was told of that, and nobody when it was told of none, so
 * a run of the suite starts no fetch it did not set up.
 */
export function revocationSource (env: NodeJS.ProcessEnv = process.env): RevocationSource | undefined {
  if (!SEAM_ENABLED) return { address: REVOCATION_ADDRESS }
  const raw = env['ORIVON_TEST_REVOCATIONS_URL']?.trim()
  return raw !== undefined && (raw === REVOCATION_ADDRESS || LOOPBACK_HTTP.test(raw)) ? { address: raw, schedule: TEST_SCHEDULE } : undefined
}
