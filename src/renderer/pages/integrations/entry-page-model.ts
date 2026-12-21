// What an integration's own page draws around what main sent, with no DOM: the package that holds the integration, the
// chips of its hero in the order they stand, where "All integrations of this kind" leads and the card colour behind the
// hero. Pure.
import { scoreWords } from './entry-words.js'
import { infoPathOf, tintOf, withoutMarks } from './package-model.js'
import type { Place } from './router.js'
import type { EntryDetail, IntegrationType, PackageCard } from './types.js'

/** The package whose members include the integration `id`, or undefined when none holds it (a row no package lists). */
export const packageOf = (cards: readonly PackageCard[], id: string): PackageCard | undefined =>
  cards.find((card) => card.members.some((member) => member.entry === id))

/**
 * The card of the package that holds the integration `id` as its page draws it, as one string; '' when no package holds it. The page shows no Web3
 * mark of the package or of its integrations, so a card whose marks alone changed reads the same.
 */
export function drawnCardOf (cards: readonly PackageCard[], id: string): string {
  const card = packageOf(cards, id)
  if (card === undefined) return ''
  return JSON.stringify(withoutMarks(card))
}

/** The link from the hero to the package the integration is part of. */
export interface PartOf {
  readonly words: string
  readonly path: string
}

/** What the hero says of the integration besides its name: main's chips split into the type and the codes, then the rest. */
export interface HeroFacts {
  /** The type's name as main wrote it ("Network node"), or "Widget" for a widget of a site. */
  readonly kind: string | undefined
  readonly codes: readonly string[]
  /** The offering site's own score; it is not the integration's mark. */
  readonly score: string | undefined
  readonly verified: boolean
  /** The row came with the browser and records no count of tests: its hero says so in place of the verified chip. */
  readonly cameWithBrowser: boolean
  readonly partOf: PartOf | undefined
}

/** Main's `chips` are the type's name, then the first codes the integration provides. */
export function heroFacts (detail: EntryDetail, card: PackageCard | undefined): HeroFacts {
  const [kind, ...codes] = detail.chips
  return {
    kind,
    codes,
    score: detail.score === undefined ? undefined : scoreWords(detail.score),
    verified: detail.verification?.verified === true,
    cameWithBrowser: detail.verification?.carried === true,
    partOf: card === undefined ? undefined : { words: `Part of the ${card.title} package`, path: infoPathOf(card.name) }
  }
}

/** The colour behind the hero: the package's, so an integration shows the colour its package's card wears, else one of its own id. */
export const heroTint = (id: string, card: PackageCard | undefined): string => tintOf(card?.name ?? id)

/** The place "All integrations of this kind" opens: the type's list, Loading for the data-gathering rows, none for a type the page hides. */
export function kindPlace (type: IntegrationType, listed: ReadonlyMap<IntegrationType, unknown>): Place | undefined {
  if (!listed.has(type)) return undefined
  return type === 'data-gathering' ? { view: 'loading' } : { view: 'type', type }
}
