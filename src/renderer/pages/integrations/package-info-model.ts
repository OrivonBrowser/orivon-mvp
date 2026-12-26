// What a package's Info page draws, with no DOM: where the package comes from, its integrations by type (each a row that opens the integration's own page,
// or says it is always on), the grants its integrations hold as one list, what they provide, and the words for a package that is not installed. Pure.
import { isGrantIconKind } from '../shared/grant-icons.js'
import type { GrantIconKind } from '../shared/grant-icons.js'
import type { TypeFacts } from './index-model.js'
import { memberMarkOf } from './package-model.js'
import type { MarkRef } from './package-model.js'
import { pathFor } from './router.js'
import type { Place } from './router.js'
import type { IntegrationMark } from '../../../trust/integration-mark.js'
import type { DetailGrant, EntryDetail, IntegrationType, LevelFact, PackageCard } from './types.js'

/** The most integrations whose pages the Info page asks for: a package of more still lists them all, and says where the grants stop. */
export const MAX_DETAILED = 64
/** The most values of one kind (codes, schemes) a package's details list before they are counted. */
export const MAX_VALUES = 12

/** What a site writes to link to a package's page: shown beside the package's details, never a link. */
export const orvintLinkOf = (name: string): string => `orvint://GUI/${name}`

export interface InfoMember {
  readonly name: string
  /** The codes the integration answers, when its page was read. */
  readonly detail?: string
  readonly mark: MarkRef
  /** The registry id of the integration; absent for a protocol the browser always serves. */
  readonly entry?: string
  /** The Web3 mark the integration's row wears, drawn beside its name; absent for a protocol the browser always serves. */
  readonly levelMark?: IntegrationMark
  /** The integration's own page; absent for a protocol the browser always serves. */
  readonly entryPath?: string
  readonly alwaysOn: boolean
}

export interface InfoGroup {
  readonly type: IntegrationType
  readonly label: string
  /** The type's own place, absent for a type the page does not list. */
  readonly place?: string
  readonly linkWords?: string
  readonly members: readonly InfoMember[]
}

const placeOfType = (type: IntegrationType, types: ReadonlyMap<IntegrationType, TypeFacts>): Place | undefined => {
  if (!types.has(type)) return undefined
  return type === 'data-gathering' ? { view: 'loading' } : { view: 'type', type }
}

const codesOf = (detail: EntryDetail | undefined): string | undefined => {
  const codes = detail?.provides.find((line) => line.label === 'Codes')?.values ?? []
  return codes.length === 0 ? undefined : codes.join(', ')
}

/** The package's integrations by type, in the order of the card's members (the order of the types). */
export function groupsOf (
  card: PackageCard,
  icons: Readonly<Record<string, string>>,
  types: ReadonlyMap<IntegrationType, TypeFacts>,
  details: ReadonlyMap<string, EntryDetail>
): InfoGroup[] {
  const groups: Array<{ type: IntegrationType, members: InfoMember[] }> = []
  for (const member of card.members) {
    let group = groups.find((each) => each.type === member.type)
    if (group === undefined) { group = { type: member.type, members: [] }; groups.push(group) }
    const codes = member.entry === undefined ? undefined : codesOf(details.get(member.entry))
    group.members.push({
      name: member.name,
      ...(codes === undefined ? {} : { detail: codes }),
      mark: memberMarkOf(card, member, icons),
      ...(member.entry === undefined || member.alwaysOn === true ? {} : { entry: member.entry }),
      ...(member.levelMark === undefined || member.alwaysOn === true ? {} : { levelMark: member.levelMark }),
      ...(member.entry === undefined || member.alwaysOn === true ? {} : { entryPath: pathFor({ view: 'entry', id: member.entry }) }),
      alwaysOn: member.alwaysOn === true
    })
  }
  return groups.map((group) => {
    const label = types.get(group.type)?.label ?? group.type
    const place = placeOfType(group.type, types)
    return {
      type: group.type,
      label,
      ...(place === undefined ? {} : { place: pathFor(place), linkWords: `Open ${label}` }),
      members: group.members
    }
  })
}

/** What one grant of the package reads, over its integrations: Off when one of them needs it and it is gone (the integration's page has the Allow), Required when any of them cannot do without it, else On, Off, or On for some. */
export type GrantState = 'Required' | 'On' | 'Off' | 'On for some'

export interface GrantLine {
  readonly id: string
  readonly words: string
  readonly detail?: string
  readonly icon: GrantIconKind
  readonly state: GrantState
}

/**
 * The grants of the package's integrations as one list, in the order they first appear. A grant's id names its kind alone, so two share a line only
 * when their words and detail are the same: a wider one is never drawn as the first one's words.
 */
export function grantsOf (details: readonly EntryDetail[]): GrantLine[] {
  const seen = new Map<string, { first: DetailGrant, required: boolean, gone: boolean, on: number, off: number }>()
  for (const detail of details) {
    for (const grant of detail.grants) {
      const key = JSON.stringify([grant.id, grant.words, grant.detail])
      const held = seen.get(key) ?? { first: grant, required: false, gone: false, on: 0, off: 0 }
      held.required ||= !grant.optional
      held.gone ||= grant.allow === true
      if (grant.on) held.on += 1
      else held.off += 1
      seen.set(key, held)
    }
  }
  return [...seen.values()].map(({ first, required, gone, on, off }) => ({
    id: first.id,
    words: first.words,
    ...(first.detail === undefined ? {} : { detail: first.detail }),
    icon: isGrantIconKind(first.icon) ? first.icon : 'code-network',
    state: gone ? 'Off' : required ? 'Required' : off === 0 ? 'On' : on === 0 ? 'Off' : 'On for some'
  }))
}

export interface ProvidedLine {
  readonly label: string
  readonly values: readonly string[]
  /** How many more values the package has than are listed. */
  readonly more: number
}

/** What the integrations provide, one line for each kind (codes, address schemes, names), the values joined over the integrations. */
export function providedOf (details: readonly EntryDetail[]): ProvidedLine[] {
  const byLabel = new Map<string, Set<string>>()
  for (const detail of details) {
    for (const line of detail.provides) {
      const values = byLabel.get(line.label) ?? new Set<string>()
      for (const value of line.values) values.add(value)
      byLabel.set(line.label, values)
    }
  }
  return [...byLabel].map(([label, values]) => ({ label, values: [...values].slice(0, MAX_VALUES), more: Math.max(0, values.size - MAX_VALUES) }))
}

/** The Web3 Score of the site that offers the package, as the stat tile says it: the level, and who judged it. */
export const levelWords = (fact: LevelFact): { readonly level: string, readonly by: string } => ({ level: `Web3 Score L${String(fact.level)}`, by: fact.by })

/** "1 integration", "4 integrations". */
export const integrationCountWords = (count: number): string => `${String(count)} ${count === 1 ? 'integration' : 'integrations'}`

/** The lines of a description: the manifest's line breaks, empty lines left out. Text only, whatever the site wrote. */
export const linesOf = (text: string | undefined): string[] => (text ?? '').split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== '')

/** An address the page may link to: a plain https one, with the host to show for it, else nothing. A site's homepage and its origin are linked only so. */
export function plainLink (address: string | undefined): { readonly href: string, readonly host: string } | undefined {
  if (address === undefined) return undefined
  try {
    const url = new URL(address)
    return url.protocol === 'https:' && url.username === '' && url.password === '' ? { href: url.href, host: url.host } : undefined
  } catch {
    return undefined
  }
}

/** What the page says of a name no package holds. */
export const NOT_INSTALLED = {
  title: 'Package not installed',
  words: (name: string): string => `Nothing in this browser is named ${name}. It may have been removed, or never added.`,
  lookFor: 'See what the catalogues offer for it'
} as const

export const UNAVAILABLE_WORDS = 'Packages are not available here.'
