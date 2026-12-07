// What the index draws of the packages, with no DOM: a card of the shelf (its tint, its words, its pairs of a type's glyph and a mark), and the
// providers of an index tile (the packages that hold a member of its type). Pure.
import { isUnpackedOrigin } from '../../../integrations/unpacked-origin.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import { vettedIcon, serviceMark } from '../shared/service-icon.js'
import { pathFor } from './router.js'
import type { Place } from './router.js'
import type { IntegrationRow, IntegrationType, PackageCard, PackageMember } from './types.js'
import { UNPACKED_LABEL } from './unpacked-words.js'

/** The place that lists every package. */
export const ALL_PACKAGES_PATH = pathFor({ view: 'packages' })

/** The place of one package's Info page. */
export const infoPathOf = (name: string): string => pathFor({ view: 'package', name })

/** The address of a package's own page, which main serves. */
export const guiAddressOf = (name: string): string => `orivon://integrations/GUI/${encodeURIComponent(name)}`

/** The page main serves a package's own page as, and the place in it that names the package: what `ctx.openPage` is asked for. */
export const GUI_PAGE = 'package-gui'
export const guiPlaceOf = (name: string): string => `/GUI/${encodeURIComponent(name)}`

/** A mark to draw: the address of a bundled mark or of the icon main vetted, or none, when the letter of `name` is drawn. */
export interface MarkRef {
  readonly src?: string
  readonly name: string
}

const MODEL_CODE = 'LLM_0_1'

/** Most pairs of a card's cover; the rest are counted. */
export const MAX_PAIRS = 6
/** Most providers a tile shows as chips; the rest are counted. */
export const MAX_CHIPS = 5

/** A package's name as a chip says it: the browser's own packages need no "Orivon" or "Default" in front of each. */
export function shortTitle (title: string): string {
  const rest = title.replace(/^(?:Orivon|Default)\s+/i, '')
  return rest === '' ? title : `${rest.charAt(0).toUpperCase()}${rest.slice(1)}`
}

/** The colour of the field behind a package's mark, for the cards of the browser's own packages the colour of the service. */
const BRAND_TINTS: Readonly<Record<string, string>> = {
  'orivon.ipfs': '#0d9488',
  'orivon.swarm': '#f59e0b',
  'orivon.ethereum': '#6366f1',
  'orivon.ens': '#3b82f6',
  'orivon.wallet': '#4f46e5',
  'orivon.nym': '#1f2937',
  'orivon.thorchain': '#0891b2',
  'orivon.boltz': '#7c3aed',
  'orivon.uniswap': '#db2777'
}

/** The same name always gets the same colour: a hue from a hash of the name, dark enough that the white words of a cover read on it. */
export function tintOf (name: string): string {
  const known = Object.hasOwn(BRAND_TINTS, name) ? BRAND_TINTS[name] : undefined
  if (known !== undefined) return known
  let hash = 0x811c9dc5
  for (const unit of name) hash = Math.imul(hash ^ (unit.codePointAt(0) ?? 0), 0x01000193) >>> 0
  return `hsl(${String(hash % 360)} 48% 34%)`
}

const sourceOf = (id: string | undefined, vetted: string | undefined): string | undefined => serviceMark(id) ?? vettedIcon(vetted)

/** The mark of a whole package: the bundled one a built-in names, else the icon of its first member that has one. */
export function markOf (card: PackageCard, icons: Readonly<Record<string, string>>): MarkRef {
  const own = serviceMark(card.mark)
  const src = own ?? card.members.map((member) => member.entry === undefined ? undefined : vettedIcon(icons[member.entry])).find((url) => url !== undefined)
  return { name: card.title, ...(src === undefined ? {} : { src }) }
}

/** The mark of one member: its own, else its icon, else the package's. */
export function memberMarkOf (card: PackageCard, member: PackageMember, icons: Readonly<Record<string, string>>): MarkRef {
  const src = sourceOf(member.mark, member.entry === undefined ? undefined : icons[member.entry])
  return src === undefined ? markOf(card, icons) : { name: card.title, src }
}

export interface Pair {
  readonly type: IntegrationType
  readonly mark: MarkRef
}

/** One pair for each type-and-mark the package's members make, in their order, so a package of twenty members is not twenty pairs: the first `MAX_PAIRS`, and how many more. */
export function pairsOf (card: PackageCard, icons: Readonly<Record<string, string>>): { readonly pairs: readonly Pair[], readonly more: number } {
  const seen = new Set<string>()
  const all: Pair[] = []
  for (const member of card.members) {
    const mark = memberMarkOf(card, member, icons)
    const key = `${member.type}\n${mark.src ?? ''}`
    if (seen.has(key)) continue
    seen.add(key)
    all.push({ type: member.type, mark })
  }
  return { pairs: all.slice(0, MAX_PAIRS), more: Math.max(0, all.length - MAX_PAIRS) }
}

/** A card with the Web3 marks it carries left out, its own and each integration's: the part of a card a verdict that lands never changes. */
export function withoutMarks (card: PackageCard): Omit<PackageCard, 'levelMark' | 'members'> & { readonly members: ReadonlyArray<Omit<PackageMember, 'levelMark'>> } {
  const { levelMark: _mark, members, ...rest } = card
  return { ...rest, members: members.map(({ levelMark: _own, ...member }) => member) }
}

/** Whether the package is a folder on this computer loaded for testing: no site offers it, so it is named by its folder and linked nowhere. */
export const isUnpackedCard = (card: Pick<PackageCard, 'origin'>): boolean => card.origin !== undefined && isUnpackedOrigin(card.origin)

/** Whether the browser itself supplies the package: one of its own table, or one the build carries (`carried` of the card). A person reads both as "Built in", and neither names a site or a verified name. */
export const isShippedCard = (card: Pick<PackageCard, 'builtIn' | 'carried'>): boolean => card.builtIn || card.carried === true

/** Where a package comes from, as its card says it: "Built in", the folder it was loaded from, or the site that offers it. */
export function originWords (card: Pick<PackageCard, 'builtIn' | 'carried' | 'site' | 'origin'>): string {
  if (isShippedCard(card)) return 'Built in'
  return isUnpackedCard(card) ? card.site ?? UNPACKED_LABEL : `From ${card.site ?? card.origin ?? 'a site'}`
}

export interface ShelfCard {
  readonly name: string
  readonly title: string
  readonly tint: string
  readonly countWords: string
  readonly origin: string
  readonly verified: boolean
  readonly hasGui: boolean
  readonly guiAddress: string
  readonly infoPath: string
  readonly guiLabel: string
  readonly infoLabel: string
  readonly mark: MarkRef
  /** What the card wears beside its name: the Web3 mark of a package that is Web3 all through, as main sent it (read again where it is drawn); none for any other. */
  readonly levelMark?: IntegrationMark
  readonly hasPicture: boolean
  readonly pairs: readonly Pair[]
  readonly morePairs: number
}

/** What one card of the shelf draws. Open GUI is there only for a package that has a page of its own. */
export function shelfCardOf (card: PackageCard, icons: Readonly<Record<string, string>>): ShelfCard {
  const { pairs, more } = pairsOf(card, icons)
  const count = card.members.length
  return {
    name: card.name,
    title: card.title,
    tint: tintOf(card.name),
    countWords: `${String(count)} ${count === 1 ? 'integration' : 'integrations'}`,
    origin: originWords(card),
    verified: card.verified && !isShippedCard(card),
    hasGui: card.hasGui,
    guiAddress: guiAddressOf(card.name),
    infoPath: infoPathOf(card.name),
    guiLabel: `Open GUI of ${card.title}`,
    infoLabel: `Info about ${card.title}`,
    mark: markOf(card, icons),
    ...(card.levelMark === undefined ? {} : { levelMark: card.levelMark }),
    hasPicture: card.hasPicture === true,
    pairs,
    morePairs: more
  }
}

/** What a tile's providers are: the packages with a member of `type`, and for Models only the members that answer `key`. */
export interface Provides {
  readonly type: IntegrationType
  readonly key?: string
}

/** What the tile that opens `place` previews: its type's providers; none for a place that is no type's (Health). */
export function providesOf (place: Place): Provides | null {
  switch (place.view) {
    case 'type': return { type: place.type }
    case 'loading': return { type: 'data-gathering' }
    case 'models': return { type: 'network-node', key: MODEL_CODE }
    default: return null
  }
}

export interface Chip {
  readonly name: string
  readonly short: string
  readonly mark: MarkRef
}

export interface TileProviders {
  readonly chips: readonly Chip[]
  /** How many providers the chips leave out. */
  readonly more: number
  /** Names the providers left out, for the `+N` chip's title. */
  readonly moreTitle: string
}

/** The packages that hold what `provides` names, in the order they were given: those with a member of its type, and for Models only a member that answers its code. */
export function holdersOf (provides: Provides | null, cards: readonly PackageCard[], rows: readonly Pick<IntegrationRow, 'id' | 'key'>[]): readonly PackageCard[] {
  if (provides === null) return []
  const answering = provides.key === undefined ? null : new Set(rows.filter((row) => row.key === provides.key).map((row) => row.id))
  return cards.filter((card) => card.members.some((member) =>
    member.type === provides.type && (answering === null || (member.entry !== undefined && answering.has(member.entry)))))
}

/** The packages that provide what `provides` names, in the shelf's order, as the first `MAX_CHIPS` chips and what is left. */
export function providersOf (provides: Provides | null, cards: readonly PackageCard[], rows: readonly Pick<IntegrationRow, 'id' | 'key'>[], icons: Readonly<Record<string, string>>): TileProviders {
  const holders = holdersOf(provides, cards, rows)
  const left = holders.slice(MAX_CHIPS)
  return {
    chips: holders.slice(0, MAX_CHIPS).map((card) => ({ name: card.title, short: shortTitle(card.title), mark: markOf(card, icons) })),
    more: left.length,
    moreTitle: left.length === 0 ? '' : `${String(left.length)} more: ${left.map((card) => card.title).join(', ')}`
  }
}
