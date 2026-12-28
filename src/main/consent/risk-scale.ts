// The four levels a risk from the table (`../../standards/risk-table.ts`) is shown at, and the one rule that may show
// a high one lower. Presentation only: the broker grants the same whatever a level is shown as, and a risk
// that decides something other than a colour reads the table's number, never a level from here.

export type RiskLevel = 'low' | 'medium' | 'high' | 'severe'

const MEDIUM_FROM = 4
const HIGH_FROM = 7
const SEVERE_FROM = 10

/** The levels in rising order: a row that stands for several groups is shown at the highest of them. */
export const RISK_ORDER: Readonly<Record<RiskLevel, number>> = { low: 0, medium: 1, high: 2, severe: 3 }

/** The risk a softened high level is carried at: the top of medium, so whatever reads it as a number reads amber. */
export const SOFTENED_RISK = 6

/**
 * 0-3 low, 4-6 medium, 7-9 high, 10 severe. A number off the scale is read by its nearest end, and NaN as severe: a
 * value no one can rank is never the one that lowers a level.
 */
export function riskLevelOf (risk: number): RiskLevel {
  if (Number.isNaN(risk) || risk >= SEVERE_FROM) return 'severe'
  if (risk >= HIGH_FROM) return 'high'
  if (risk >= MEDIUM_FROM) return 'medium'
  return 'low'
}

/** What a site's Web3 Score says that may soften a high level, resolved for one site (`./score-softening.ts`). */
export interface SofteningFacts {
  /** `consent.softenForLevel4`. */
  readonly enabled: boolean
  /** The provider first in the person's order rates the site Level 4, and is not pending or unreachable. */
  readonly firstPriorityLevel4: boolean
  /** Any chosen provider warns about the site. */
  readonly anyWarning: boolean
}

/**
 * The level to show. High shows as medium only when all three facts hold; severe never softens, and low and medium
 * have nothing to lose. Unlocking takes agreement, which is why a warning from any provider counts and a Level 4
 * from the first one alone does not.
 */
export function shownRisk (level: RiskLevel, facts: SofteningFacts): RiskLevel {
  if (level !== 'high') return level
  return facts.enabled && facts.firstPriorityLevel4 && !facts.anyWarning ? 'medium' : 'high'
}

/** Whether a prompt whose rows are shown at `levels` must be confirmed by pressing twice: any row high or severe. */
export function needsDoublePress (levels: readonly RiskLevel[]): boolean {
  return levels.some((level) => level === 'high' || level === 'severe')
}
