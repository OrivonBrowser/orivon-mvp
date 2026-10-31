// What site telemetry may learn about an address from the trust layer: the level shown, and whether
// a Web3 Score provider's judgement is the reason for it. Read from `judgedShown`, which is false
// where an evaluation does not count (an unlisted name), never from the verdict alone.
import type { SiteTrust } from '../browsing/site-trust.js'
import type { SiteTrustAnswer } from '../../telemetry/site-tracker.js'

export function siteFactsOf (trust: SiteTrust | null | undefined): SiteTrustAnswer | null {
  return trust === undefined || trust === null ? null : { level: trust.displayedLevel, judged: trust.judgedShown }
}
