// The words and facts of the Scores page, with no DOM: the providers it lists in the person's order, how many they are, and the line
// under them. The path over the page is `scoresPath` in `path-model.ts`; the marks' own words are `../shared/web3-level-legend.ts`.
import { countOf, groupsOf, rowsOf } from './model.js'
import { isTried } from './path-model.js'
import type { IntegrationRow, Snapshot } from './types.js'

export const PROVIDERS_TITLE = 'Providers, in the order they are asked'
export const LEGEND_TITLE = 'What you see beside an address'

/** The Web3 Score providers, in the person's order. */
export function scoreProviders (snapshot: Snapshot): IntegrationRow[] {
  return groupsOf(snapshot, 'web3-score').flatMap((group) => rowsOf(snapshot, group))
}

/** How many providers there are, beside the title over their rows: the number the page's count shows. */
export function providerCountWords (snapshot: Snapshot): string {
  const count = countOf(snapshot, 'web3-score')
  return count === 0 ? 'No providers' : count === 1 ? 'One provider' : `${String(count)} providers`
}

const NO_VERDICT_LINE = 'no site gets a verdict from a provider'

/**
 * The line under the providers. A single provider has nothing to put in order, which it says before saying what turning it off does;
 * several are asked from the top, and say how to move one. Null when there is no provider to say anything of.
 */
export function providersFoot (rows: readonly IntegrationRow[]): string | null {
  const [only] = rows
  if (only === undefined) return null
  if (rows.length === 1) {
    const alone = 'This kind has one provider, so there is nothing to put in order.'
    return isTried(only) ? `${alone} Turn it off and ${NO_VERDICT_LINE}.` : `${alone} It is off, so ${NO_VERDICT_LINE}.`
  }
  const order = 'Providers are asked from the top. Drag one by its grip, or press Alt+Up or Alt+Down on it, to put it in another place.'
  return rows.some(isTried) ? order : `${order} None is on, so ${NO_VERDICT_LINE}.`
}
