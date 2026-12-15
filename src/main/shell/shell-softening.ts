// What the shell answers when a consent surface asks whether a site's high-risk rows are shown softened
// (../consent/score-softening.ts): the Website level the toolbar shield shows for the origin, and the setting.
// Published at launch as `ctx.scoreSofteningFor`, beside the other facts the shell alone can answer.
import type { SiteTrust, Web3Score } from '../browsing/site-trust.js'
import { web3Score } from '../browsing/site-trust.js'
import { createScoreSoftening } from '../consent/score-softening.js'
import type { ShownScore, SofteningLookup } from '../consent/score-softening.js'
import { scoreLevelOverrideFor } from '../dev/score-levels.js'
import { judgeOf } from '../../trust/provider-look.js'
import { NO_MIX } from '../../trust/score-mix.js'
import type { Mix } from '../../trust/score-mix.js'
import type { QuestionBadge } from './question/question-rows.js'

export interface ShellSofteningDeps {
  /** The trust the shield would show for an origin as the tab `tab` shows it, from any window; `undefined` when there is no window to ask. The tab's document decides, not the mount the site holds now. */
  readonly siteTrustFor: (origin: string, tab: number) => Promise<SiteTrust | null> | undefined
  /** The tab that decides a prompt for `origin` (`questionTabOn`): `asking` is the web contents id of the tab that asked, when the question knows it; undefined when no tab is known. */
  readonly tabOn: (origin: string, asking?: number) => QuestionTab | undefined
  /** `consent.softenForLevel4`. */
  readonly enabled: () => boolean
  /** `wallet.connectAtLevel4`. */
  readonly connectAtLevel4?: () => boolean
  readonly waitMs?: number
  /** `SofteningSources.joined`: the pre-install's try of a score provider in hand, waited for before the shield is read. */
  readonly joined?: () => Promise<void>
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
  const by = judgeOf(score.judgedBy, score.look, score.level)
  if (by !== undefined || score.look !== undefined) return { level: score.level, ...(by === undefined ? {} : { by }), ...(score.look === undefined ? {} : { look: score.look }) }
  return score.unscored ? { level: null } : { level: score.level }
}

/**
 * The shield's score as softening reads it: judged only when the verdict shown is the first provider's and the mix
 * unlocks (`mix.unlock`), so a level the browser observed itself, a lookup under way, one that failed and a level a later
 * provider gave all read as not judged. Any warning from any provider is carried whole.
 */
export function shownScoreOf (score: Web3Score | null, mix: Mix = NO_MIX): ShownScore | undefined {
  if (score === null) return undefined
  const shown = score.judgedBy !== undefined && !score.overridden && !score.pending && !score.unreachable
  return { judged: shown && mix.unlock, level: score.level, anyWarning: mix.warnings.length > 0, warnings: mix.warnings, badge: badgeOf(score) }
}

/** Of the tabs showing one origin, in any session, the first whose document a server nothing checked sent (plain HTTP, or HTTPS), else the first: a question about the origin is softened only if no tab shows it from one. */
export function strictestTab<T> (tabs: readonly T[], unchecked: (tab: T) => boolean): T | undefined {
  return tabs.find(unchecked) ?? tabs[0]
}

/** `strictestTab` by the two records of how a tab's own document was served: a tab whose record is unchecked HTTPS counts as well as one whose record is plain HTTP. */
export function strictestTabOn<T> (tabs: readonly T[], origin: string, loads: { readonly uncheckedHttpIn: (tab: T, origin: string) => boolean, readonly uncheckedHttpsIn: (tab: T, origin: string) => boolean }): T | undefined {
  return strictestTab(tabs, (tab) => loads.uncheckedHttpIn(tab, origin) || loads.uncheckedHttpsIn(tab, origin))
}

/** The tab a question about an origin reads the shield for. */
export interface QuestionTab {
  readonly id: number
  /** The tab that asked does not show the origin yet, so its document is not the one the bar will mark: its badge is drawn and nothing softens or unlocks for it. */
  readonly badgeOnly?: true
}

/**
 * The tab whose document decides a question about `origin`: a tab that shows the origin from a server nothing checked (`strictestTabOn`), so the question is softened only if no tab
 * shows it from one; else the tab that asked (`asking`) when it shows the origin too; else the first tab that shows it. When no tab shows the origin, the tab that asked is read for the
 * badge alone (`badgeOnly`): its own document has not committed, so what it will show is not yet known and nothing is softened on a guess. With none of these, no tab.
 */
export function questionTabOn<T extends { readonly id: number }> (tabs: readonly T[], origin: string, loads: { readonly uncheckedHttpIn: (tab: T, origin: string) => boolean, readonly uncheckedHttpsIn: (tab: T, origin: string) => boolean }, asking?: number): QuestionTab | undefined {
  const strictest = strictestTabOn(tabs, origin, loads)
  if (strictest !== undefined && (loads.uncheckedHttpIn(strictest, origin) || loads.uncheckedHttpsIn(strictest, origin))) return { id: strictest.id }
  if (asking !== undefined && tabs.some((tab) => tab.id === asking)) return { id: asking }
  if (strictest !== undefined) return { id: strictest.id }
  return asking === undefined ? undefined : { id: asking, badgeOnly: true }
}

export function createShellSoftening (deps: ShellSofteningDeps): SofteningLookup {
  return createScoreSoftening({
    developerOverride: scoreLevelOverrideFor,
    enabled: deps.enabled,
    ...(deps.connectAtLevel4 === undefined ? {} : { connectAtLevel4: deps.connectAtLevel4 }),
    shownScore: async (origin, asking) => {
      const tab = deps.tabOn(origin, asking)
      const trust = tab === undefined ? null : await deps.siteTrustFor(origin, tab.id) ?? null
      const shown = shownScoreOf(web3Score(trust), trust?.mix)
      return tab?.badgeOnly === true && shown !== undefined ? { ...shown, judged: false } : shown
    },
    ...(deps.waitMs === undefined ? {} : { waitMs: deps.waitMs }),
    ...(deps.joined === undefined ? {} : { joined: deps.joined })
  })
}
