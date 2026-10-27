// What the shell answers when a consent surface asks whether a site's high-risk rows are shown softened
// (../consent/score-softening.ts): the Website level the toolbar shield shows for the origin, and the setting.
// Published at launch as `ctx.scoreSofteningFor`, beside the other facts the shell alone can answer.
import type { SiteTrust, Web3Score } from '../browsing/site-trust.js'
import { web3Score } from '../browsing/site-trust.js'
import { createScoreSoftening } from '../consent/score-softening.js'
import type { ShownScore, SofteningLookup } from '../consent/score-softening.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import type { QuestionBadge } from './question/question-rows.js'

export interface ShellSofteningDeps {
  /** The trust the shield would show for an origin, from any window; `undefined` when there is no window to ask. */
  readonly siteTrustFor: (origin: string) => Promise<SiteTrust | null> | undefined
  /** `consent.softenForLevel4`. */
  readonly enabled: () => boolean
  readonly waitMs?: number
}

/**
 * What the badge beside a question's origin says about the shield's score. A developer override has a level and no
 * provider. A settled score with no judgement behind it (a provider chosen that answered with nothing, or could not
 * assess the page) is `Not rated`. A lookup under way, one that failed and a profile with no provider chosen draw no
 * badge: `Not rated` says a provider answered, and the shield tells those states apart.
 */
export function badgeOf (score: Web3Score): QuestionBadge | undefined {
  if (score.overridden) return { level: score.level }
  if (score.pending || score.unreachable || score.noProvider) return undefined
  if (score.judgedBy !== undefined) return { level: score.level, by: score.judgedBy }
  return score.unscored ? { level: null } : { level: score.level }
}

/**
 * The shield's score as softening reads it: judged only when a provider's verdict is what is shown, so a level the browser
 * observed itself, a lookup under way and one that failed all read as not judged. No provider gives a warning yet, so none warns.
 */
export function shownScoreOf (score: Web3Score | null): ShownScore | undefined {
  if (score === null) return undefined
  return { judged: score.judgedBy !== undefined && !score.overridden && !score.pending && !score.unreachable, level: score.level, anyWarning: false, badge: badgeOf(score) }
}

export function createShellSoftening (deps: ShellSofteningDeps): SofteningLookup {
  return createScoreSoftening({
    developerOverride: scoreLevelOverrideFor,
    enabled: deps.enabled,
    shownScore: async (origin) => shownScoreOf(web3Score(await deps.siteTrustFor(origin) ?? null)),
    ...(deps.waitMs === undefined ? {} : { waitMs: deps.waitMs })
  })
}
