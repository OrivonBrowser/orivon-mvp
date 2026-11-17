// The rows of Settings' search that open a package: one for the list of every package and one for each package the browser holds, by its title. The rows of
// the packages are as many as the packages, which main lists, so they are filled in once the page has read them (`integrations.ts`).
import { restFor } from '../../integrations/router.js'
import { originWords } from '../../integrations/package-model.js'
import type { PackageCard } from '../../integrations/types.js'
import type { Row } from '../model.js'

const nothing = { type: 'info', text: () => '' } as const

/** Opens the list of every package. */
export const ALL_PACKAGES_ROW: Row = {
  id: 'integrations-packages',
  label: 'All packages',
  help: 'Every package of integrations, the browser\'s own and the ones sites offer, with its Info page and, where it has one, its page to open.',
  keywords: ['integrations', 'packages', 'package', 'play with ownership', 'shelf', 'info', 'gui', 'installed'],
  rest: restFor({ view: 'packages' }),
  control: nothing
}

/** Opens the Info page of `card`. */
export function packageRow (card: PackageCard): Row {
  return {
    id: `integrations-package-${card.name}`,
    label: card.title,
    help: card.summary ?? `The package ${card.name}. ${originWords(card)}.`,
    keywords: ['integrations', 'package', 'info', card.name, ...(card.site === undefined ? [] : [card.site])],
    rest: restFor({ view: 'package', name: card.name }),
    control: nothing
  }
}
