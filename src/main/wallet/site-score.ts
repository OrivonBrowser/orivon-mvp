// The score a wallet sheet names for the site that asks, read from the trust the address bar reads for the same page and by
// the same two rules: `web3Score` says what the bar shows, `badgeOf` what the first-visit question draws beside its origin
// from it. So the bar, the question and every sheet (a signature, a transaction, a payment) name one level from one verdict,
// and a provider stands beside a level only when it gave that level. Pure: the trust is handed in.
import type { SiteTrust } from '../browsing/site-trust.js'
import { web3Score } from '../browsing/site-trust.js'
import { badgeOf } from '../shell/shell-softening.js'
import type { SiteScore } from './asking-place.js'

/**
 * `Not rated` (`level: null`) for a page whose trust is not known, one no provider judged, one a provider is still being asked
 * about or could not be reached for, and when no provider is chosen: a sheet has no place to say a lookup is under way, and a
 * level it cannot stand behind is not drawn. A level this browser observed alone (Level 1, a developer's override) is named
 * with no provider beside it.
 *
 * It is the read of the tab at the moment of asking: the first-visit question is never held back for the page to be checked, so
 * a page still loading through a source nobody rated is drawn at the Level 2 that source lends, as the bar draws it, though
 * its content is judged higher.
 */
export function siteScoreOf (trust: SiteTrust | null): SiteScore {
  const shown = web3Score(trust)
  const badge = shown === null ? undefined : badgeOf(shown)
  if (badge === undefined) return { level: null }
  return { level: badge.level, ...(badge.by === undefined ? {} : { provider: badge.by }), ...(badge.look === undefined ? {} : { look: badge.look }) }
}
