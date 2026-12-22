// A high-risk grant is shown softened, as medium, on every consent surface a grant summary ever reaches -- the
// dialogs (grant-prompt-render.ts, install-consent-panel.ts), the site-info popup's switch rows
// (../permissions/site-info.ts) and the Web3sites rows in Settings (../permissions/permissions.ts) -- when the
// site's Web3 Score allows it (ADR-TBD-four-risk-levels-and-softening-by-web3-score). ONE rule, applied at
// row-building time, rather than each caller re-deriving its own "is this L4" branch -- code-guidelines.md Rule 3.
// Whether the score allows it is resolved once per site by ./score-softening.ts; this file only applies the answer.
//
// A summary marked `keepsWarning` (`bare.worker`: a program run as the person) is returned as it is at every level:
// no score makes it safer, so none softens it.
//
// WHAT THIS DOES NOT TOUCH: the rollback warning (update-outcomes-prompt.ts,
// describeRollbackChoice) and the "this app asked for these together"
// staged note (site-info/main-view.ts) never go through
// `describeCapabilityGrant`/`describePickedPath` at all -- they are not
// about a grant's BREADTH, so softening never silences them. `summaryAtLevel`
// exists only for the summaries that ARE about breadth.

import type { CapabilityKind, Pattern } from '../../contracts/index.js'
import { capabilityRisk } from '../../standards/risk-table.js'
import type { ScoreLevel } from '../../trust/website-level.js'
import type { QuestionBadge } from '../shell/question/question-rows.js'
import type { CapabilityGrantSummary } from './grant-prompt-connect.js'
import { WARNING_MARK } from './grant-prompt-connect.js'
import { riskLevelOf, shownRisk, type RiskLevel } from './risk-scale.js'

/** A summary that warns is a high one, bar the one kind that is severe (`bare.worker`), which `keepsWarning` marks and nothing softens. */
const WARNED_LEVEL = 'high'

/**
 * `summary`, unchanged, unless it warns and `level` is 4 -- the level `./score-softening.ts` answers for a site whose
 * score softens, or a developer override forces -- in which case it is shown as medium: `warning: false`, no
 * `explanation`, and `WARNING_MARK` stripped from the start of every line of `message` (a multi-line message, one
 * origin per line, is `describeWebContextGrant`'s own shape). The WORDS a person reads otherwise never change --
 * "Unlimited network access" still says exactly that, only the alarm markers around it are gone. Returns the SAME
 * object when nothing changes, so a caller comparing rows by reference (this file's own `describeCapabilitySet`'s
 * row-merge, for one) is never confused into thinking a plain pass-through is a new row.
 *
 * A `reach` sentence survives, appended to the message: the warning is gone,
 * but "this grant also reaches a LAN address or a port Orivon keeps closed to
 * broad grants" is a fact about the grant, not an alarm about its size.
 */
export function summaryAtLevel (summary: CapabilityGrantSummary, level: ScoreLevel | undefined): CapabilityGrantSummary {
  if (!summary.warning || summary.keepsWarning === true) return summary
  if (shownRisk(WARNED_LEVEL, { enabled: true, firstPriorityLevel4: level === 4, anyWarning: false }) === WARNED_LEVEL) return summary
  const message = summary.message
    .split('\n')
    .map((line) => line.startsWith(WARNING_MARK) ? line.slice(WARNING_MARK.length) : line)
    .join('\n')
  return { warning: false, message: summary.reach === undefined ? message : `${message}. ${summary.reach}` }
}

/** The level a grant is shown at, and whether `level` lowered it: the chip a prompt draws for it, from the risk table and the same softening facts as `summaryAtLevel`. */
export function shownGrantRisk (capability: CapabilityKind, patterns: readonly Pattern[], level: ScoreLevel | undefined): { readonly risk: RiskLevel, readonly softened: boolean } {
  const base = riskLevelOf(capabilityRisk(capability, patterns))
  const risk = shownRisk(base, { enabled: true, firstPriorityLevel4: level === 4, anyWarning: false })
  return { risk, softened: risk !== base }
}

/** The line a softened row carries: who rates the site Level 4, which is why a high risk is drawn as medium. The provider comes from the badge of the same read; a developer override has none. */
export function softenedLine (site: string, badge: QuestionBadge | undefined): string {
  return `Shown as Medium because ${badge?.by ?? 'a developer setting'} rates ${site} Level 4.`
}
