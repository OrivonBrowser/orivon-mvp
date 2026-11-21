// What the list of every package draws, with no DOM: the packages in the order the shelf has them, the chips that filter them by the type of integration
// they hold, how many each chip keeps, and the words for the count. Pure.
import { holdersOf, providesOf } from './package-model.js'
import type { Provides } from './package-model.js'
import type { IndexItem, IntegrationRow, PackageCard } from './types.js'

/** The chip that keeps every package. */
export const ALL_FILTER = 'all'

export interface PackageFilter {
  /** The id of the registry's line the chip stands for (`INDEX`), or `ALL_FILTER`. */
  readonly id: string
  readonly label: string
  readonly count: number
  /** What a package must hold to be kept; null for every package. */
  readonly provides: Provides | null
}

type Held = Pick<IntegrationRow, 'id' | 'key'>

/** The browser's own packages first and the installed ones after them, each group in the order it was given: the order of the shelf. */
export function sortedPackages (cards: readonly PackageCard[]): PackageCard[] {
  return [...cards.filter((card) => card.builtIn), ...cards.filter((card) => !card.builtIn)]
}

/**
 * The chips over the list: All, then one for each line of the registry's index that names a type some package holds, in the index's order, each with how many
 * packages it keeps. A type no package holds has no chip, so a chip never keeps nothing.
 */
export function filtersOf (items: ReadonlyArray<IndexItem | 'separator'>, cards: readonly PackageCard[], rows: readonly Held[]): PackageFilter[] {
  const filters: PackageFilter[] = [{ id: ALL_FILTER, label: 'All', count: cards.length, provides: null }]
  for (const item of items) {
    if (item === 'separator') continue
    const provides = providesOf(item.place)
    if (provides === null) continue
    const count = holdersOf(provides, cards, rows).length
    if (count > 0) filters.push({ id: item.id, label: item.label, count, provides })
  }
  return filters
}

/** The chip `id` names, or All for one the list no longer has (the last holder of its type went away). */
export function filterNamed (filters: readonly PackageFilter[], id: string): PackageFilter {
  return filters.find((filter) => filter.id === id) ?? filters[0] as PackageFilter
}

/** The packages `filter` keeps, in their order. */
export function keptBy (filter: PackageFilter, cards: readonly PackageCard[], rows: readonly Held[]): readonly PackageCard[] {
  const holders = new Set(holdersOf(filter.provides, cards, rows))
  return filter.provides === null ? cards : cards.filter((card) => holders.has(card))
}

/** "1 package", "24 packages". */
export const packageCountWords = (count: number): string => `${String(count)} ${count === 1 ? 'package' : 'packages'}`
