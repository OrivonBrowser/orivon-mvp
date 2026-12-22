// The level a request is rated at, on the scale of 1 to 10 the rules answer in, and the four words a provider's explanation can move it between. Pure.

export type ScreeningRisk = 'low' | 'medium' | 'high' | 'severe'

/** Where each level starts on the scale: below `MEDIUM_FROM` is low. */
const MEDIUM_FROM = 4
const HIGH_FROM = 7
const SEVERE_FROM = 10

/** What a level is given as on the scale when a provider's words lower a request to it. */
const NUMBER_OF: Readonly<Record<ScreeningRisk, number>> = { low: 2, medium: 5, high: 8, severe: SEVERE_FROM }

/** The level of a risk; anything that is no number is the highest, as it is rated by the browser. */
export function levelOf (risk: number): ScreeningRisk {
  if (Number.isNaN(risk) || risk >= SEVERE_FROM) return 'severe'
  if (risk >= HIGH_FROM) return 'high'
  return risk >= MEDIUM_FROM ? 'medium' : 'low'
}

/** `base` as it stands when the level a rule found is its own, and the number of the lower level when the rule lowered it. */
export const riskNumber = (base: number, level: ScreeningRisk): number => levelOf(base) === level ? base : NUMBER_OF[level]
