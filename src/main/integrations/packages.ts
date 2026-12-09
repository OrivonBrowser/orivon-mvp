// The registry's rows grouped into packages, for the cards, the list of all packages and the Info page. Pure: the rows, the names the profile holds and
// the descriptors of the protocols that are no row come in, and nothing is read or written. A built-in package is a line of `builtins/packages.ts`; an
// installed one is the rows of one offering origin, named as the origin was added (`package-names.ts`), with what its manifest said of it. What a
// person is shown is a name, the origin it came from beside it, and whether the name says that origin (`isVerifiedName`). A name that both a line of the table
// and an installed origin hold (a package the build carries as an added integration while the table still describes some of its rows) is one card.
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { IntegrationType } from '../../contracts/index.js'
import { isVerifiedName } from '../../integrations/package-name.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import type { ProtocolDescriptor } from '../../protocols/protocol.js'
import type { IntegrationMark } from '../../trust/integration-mark.js'
import { BUILTIN_ORDER, BUILTIN_PACKAGES, packagesHolding } from './builtins/packages.js'
import type { BuiltinPackage } from './builtins/packages.js'
import { packageMarkOf } from './package-mark.js'
import { nameOfOrigin, originOfRow } from './package-names.js'
import type { ListedPackage, PackageNames } from './package-names.js'
import { siteOf } from './page-rows.js'
import { unpackedSite } from '../unpacked/unpacked-words.js'

/** One integration of a package, or a protocol the browser always serves that is no row. */
export interface PackageMember {
  readonly type: IntegrationType
  /** What the person reads: the row's name, or the addresses an always-on protocol opens. */
  readonly name: string
  /** The id of the bundled mark a built-in member shows; an installed member draws the icon main vetted for its entry (`entry`). */
  readonly mark?: string
  /** The registry id of the integration; absent for an always-on protocol, which has no row and no switch. */
  readonly entry?: string
  /** The Web3 mark the integration's row wears (`PackagesInput.markOf`), so the Info page draws each member with its own; absent for an always-on protocol and when the verdicts were not given. */
  readonly levelMark?: IntegrationMark
  readonly alwaysOn?: true
}

export interface PackageCard {
  /** `orivon.<x>` for a built-in, else the name its origin was added under. */
  readonly name: string
  readonly title: string
  readonly builtIn: boolean
  /** The origin the package came from; absent for a built-in. Every page that shows a package shows this beside the name. */
  readonly origin?: string
  /** The origin as a person reads it (`host:port`); for a folder loaded for testing, the words its rows show (`Unpacked · <folder>`). */
  readonly site?: string
  /** An installed package whose name is its https origin's own reversed host or under it. Never true for a built-in, which is the browser's, nor for a folder loaded for testing, which no site holds. */
  readonly verified: boolean
  /** An installed package the build carries: its origin is one the build's own list of packets pairs with its name (`PackagesInput.carried`). The build's own page module draws its GUI, as for a built-in; absent for every other package. */
  readonly carried?: true
  /** The id of the bundled mark a built-in package shows. */
  readonly mark?: string
  /**
   * The Web3 mark the card wears beside its name, only when all of the package is Web3: every integration that wears a mark is at Level 4 (`web3PackageMark`), from the
   * verdicts the integrations' rows wear. A member no provider judged (Web?) or one at a lower level leaves the card with no mark at all, since a package is a grouping and is
   * never judged as a whole. It is the first member's mark whole (the provider that judged it, its look) and keeps a warning any member carries. An always-on protocol and a row
   * that is no integration's code (an engine row) are not counted; absent when no member wears one, or when the verdicts were not given.
   */
  readonly levelMark?: IntegrationMark
  /** The `data:` URL of the picture the package's manifest names, once vetted by its content; absent when it names none or the file was refused. */
  readonly picture?: string
  readonly summary?: string
  /** The package's manifest names a picture. Its `data:` URL is `picture` when the cards were asked with pictures, and what `packagePicture` answers for the name. */
  readonly hasPicture?: true
  /** In the order of the integration types, then of the package's own order. */
  readonly members: readonly PackageMember[]
  readonly hasGui: boolean
}

/** A browser extension a package carries in its own files, which the Info page offers to add. */
export interface CarriedMember {
  /** The declaration's id in the package's manifest, which Add is asked with. */
  readonly id: string
  readonly name: string
  /** Whether the browser holds the copy this declaration installed. */
  readonly added: boolean
}

/** What the Info page shows: the card and what a card leaves out. */
export interface PackageDetail extends PackageCard {
  readonly description?: string
  readonly homepage?: string
  /** The extensions the package carries, when it carries any: read from the package's site when the Info page asks, never part of a card. */
  readonly carries?: readonly CarriedMember[]
}

export interface PackagesInput {
  readonly entries: readonly IntegrationEntry[]
  readonly names: Pick<PackageNames, 'of' | 'list'> & Partial<Pick<PackageNames, 'paired'>>
  /** The protocols the browser serves without a row (`BUILTIN_PROTOCOLS`). */
  readonly protocols: readonly Pick<ProtocolDescriptor, 'id' | 'schemes' | 'topLevelDomains'>[]
  /** The vetted picture of an installed package, by its origin. */
  readonly pictures?: ReadonlyMap<string, string>
  /** The mark a row wears (`integration-marks.ts`); without it no card has a `levelMark`. */
  readonly markOf?: (entry: IntegrationEntry) => IntegrationMark | undefined
  /** The folder an unpacked origin is served from; without it a folder's package is called Unpacked alone. */
  readonly folderName?: (origin: string) => string | undefined
  /** Whether the build's own list of packets pairs `origin` with its package name. Without it, or while the list is not known, no package is carried. */
  readonly carried?: (origin: string) => boolean
  /**
   * The packages the build's own list of packets pairs with an origin and the profile added (`PackageNames.listed`). One whose origin holds nothing here is still a card, carried, with no member: the page of
   * the package stays reachable and offers what it carries. Without it, or while the list is not known, a package exists only while its origin holds a row.
   */
  readonly listed?: readonly ListedPackage[]
}

const TYPE_ORDER: ReadonlyMap<IntegrationType, number> = new Map(INTEGRATION_TYPES.map((type, at) => [type, at]))

const byType = (members: readonly PackageMember[]): PackageMember[] =>
  members.map((member, at) => ({ member, at })).sort((a, b) => (TYPE_ORDER.get(a.member.type) ?? 0) - (TYPE_ORDER.get(b.member.type) ?? 0) || a.at - b.at).map((each) => each.member)

const listed = (words: readonly string[]): string => words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1] ?? ''}`

/** What an always-on protocol opens: its address schemes and the names under its top-level domains. */
function protocolWords (descriptor: Pick<ProtocolDescriptor, 'schemes' | 'topLevelDomains'>): string {
  return listed([...descriptor.schemes.map((scheme) => `${scheme}://`), ...descriptor.topLevelDomains.map((domain) => `.${domain} names`)])
}

/** The integrations of `rows`, one member for each registry id, in the order the rows stand in. */
function membersOf (rows: readonly IntegrationEntry[], mark: (row: IntegrationEntry) => string | undefined, input: PackagesInput): PackageMember[] {
  const seen = new Set<string>()
  const members: PackageMember[] = []
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    const icon = mark(row)
    const levelMark = input.markOf?.(row)
    members.push({ type: row.type, name: row.name, ...(icon === undefined ? {} : { mark: icon }), entry: row.id, ...(levelMark === undefined ? {} : { levelMark }) })
  }
  return members
}

const markOfRows = (rows: readonly IntegrationEntry[], input: PackagesInput): IntegrationMark | undefined =>
  input.markOf === undefined ? undefined : packageMarkOf(rows, input.markOf)

/** A card with the registry rows it was made from, which a card that joins two of them needs to rate as one. */
interface Held {
  readonly detail: PackageDetail
  readonly rows: readonly IntegrationEntry[]
}

function builtInCard (each: BuiltinPackage, rows: readonly IntegrationEntry[], input: PackagesInput, joining: boolean): PackageDetail | undefined {
  const own = new Map<string, number>(each.rows.map((id, at) => [id, at]))
  const ordered = [...rows].sort((a, b) => (own.get(a.id) ?? 0) - (own.get(b.id) ?? 0))
  const protocols = input.protocols.filter((descriptor) => each.protocols?.includes(descriptor.id) === true)
  const members = [
    ...membersOf(ordered, (row) => row.icon, input),
    ...protocols.map((descriptor): PackageMember => ({ type: 'protocol', name: protocolWords(descriptor), ...(each.mark === undefined ? {} : { mark: each.mark }), alwaysOn: true }))
  ]
  if (members.length === 0 && !joining) return undefined
  const levelMark = markOfRows(ordered, input)
  return {
    name: each.name,
    title: each.title,
    builtIn: true,
    verified: false,
    ...(each.mark === undefined ? {} : { mark: each.mark }),
    ...(levelMark === undefined ? {} : { levelMark }),
    ...(each.summary === undefined ? {} : { summary: each.summary }),
    members: byType(members),
    hasGui: each.gui === true
  }
}

/** The built-in package a row belongs to: the one that lists a built-in row. */
const builtInHolderOf = (row: IntegrationEntry): BuiltinPackage | undefined => row.builtIn ? packagesHolding(row)[0] : undefined

/** The built-in packages that hold at least one row the registry has, or a protocol the browser serves, or a name an installed origin holds (`installed`), in the shelf's order. */
function builtInPackages (input: PackagesInput, installed: ReadonlySet<string>): Held[] {
  const held = new Map<string, { readonly package: BuiltinPackage, readonly rows: IntegrationEntry[] }>()
  for (const row of input.entries) {
    const each = builtInHolderOf(row)
    if (each === undefined) continue
    const rows = held.get(each.name)?.rows ?? []
    rows.push(row)
    held.set(each.name, { package: each, rows })
  }
  // A package of the table stands even when none of its rows is there, if the browser serves a protocol for it or an installed origin holds its name (a package whose rows are all its packet's).
  for (const each of BUILTIN_PACKAGES) {
    if (!held.has(each.name) && (installed.has(each.name) || input.protocols.some((descriptor) => each.protocols?.includes(descriptor.id) === true))) held.set(each.name, { package: each, rows: [] })
  }
  const position = (name: string): number => { const at = BUILTIN_ORDER.indexOf(name); return at < 0 ? BUILTIN_ORDER.length : at }
  return [...held.values()]
    .sort((a, b) => position(a.package.name) - position(b.package.name) || (a.rows[0]?.installedAt ?? 0) - (b.rows[0]?.installedAt ?? 0))
    .flatMap(({ package: each, rows }) => {
      const detail = builtInCard(each, rows, input, installed.has(each.name))
      return detail === undefined ? [] : [{ detail, rows }]
    })
}

/** The card of a package the build carries whose origin holds nothing: the build's list gives its name, origin and title, and a card has nothing else to say. */
function emptyCard (pair: ListedPackage): PackageDetail {
  const site = siteOf(pair.origin)
  return { name: pair.name, title: pair.title ?? site, builtIn: false, origin: pair.origin, site, verified: isVerifiedName(pair.name, pair.origin, () => true), carried: true, members: [], hasGui: false }
}

function installedPackages (input: PackagesInput): Held[] {
  const byOrigin = new Map<string, IntegrationEntry[]>()
  for (const row of input.entries) {
    const origin = originOfRow(row)
    if (origin !== undefined) byOrigin.set(origin, [...byOrigin.get(origin) ?? [], row])
  }
  const named = new Set<string>()
  // The packages the build's list pairs with an origin stand in the list's order, before the ones a person added, which stand in the order their origins were added.
  const place = new Map((input.listed ?? []).map((pair, at) => [pair.origin, at]))
  const placeOf = (origin: string): number => place.get(origin) ?? Number.MAX_SAFE_INTEGER
  const held = [...byOrigin]
    .sort(([originA, a], [originB, b]) => placeOf(originA) - placeOf(originB) || Math.min(...a.map((row) => row.installedAt)) - Math.min(...b.map((row) => row.installedAt)))
    .flatMap(([origin, rows]): Held[] => {
      const name = nameOfOrigin(input.names, origin)
      // An origin whose address gives no name offers no package, and a name two origins could hold is shown once, for the origin that comes first in the order above.
      if (name === undefined || named.has(name)) return []
      named.add(name)
      const record = input.names.of(origin)
      const info = record?.info
      const picture = input.pictures?.get(origin)
      const levelMark = markOfRows(rows, input)
      const unpacked = isUnpackedOrigin(origin)
      const site = unpacked ? unpackedSite(input.folderName?.(origin)) : siteOf(origin)
      return [{
        detail: {
          name,
          title: record?.title ?? site,
          builtIn: false,
          origin,
          site,
          verified: !unpacked && isVerifiedName(name, origin, input.names.paired),
          ...(!unpacked && input.carried?.(origin) === true ? { carried: true as const } : {}),
          ...(levelMark === undefined ? {} : { levelMark }),
          ...(picture === undefined ? {} : { picture }),
          ...(info?.picture === undefined ? {} : { hasPicture: true as const }),
          ...(info?.summary === undefined ? {} : { summary: info.summary }),
          ...(info?.description === undefined ? {} : { description: info.description }),
          ...(info?.homepage === undefined ? {} : { homepage: info.homepage }),
          members: byType(membersOf(rows, () => undefined, input)),
          hasGui: info?.gui !== undefined
        },
        rows
      }]
    })
  // After the packages that hold something, in the list's order: a package of the build's list whose origin holds nothing, and whose name no other card has.
  const empty = (input.listed ?? []).flatMap((pair): Held[] => byOrigin.has(pair.origin) || named.has(pair.name) ? [] : [{ detail: emptyCard(pair), rows: [] }])
  return [...held, ...empty]
}

/**
 * The one card of a name that a line of the table and an installed origin both hold: the installed package's look and words (the table's own summary and mark only where it has none), its
 * origin and verdict, and the members of both, the table's first. The mark is of every row of both, rated as one package.
 */
function joinedCard (table: Held, installed: Held, input: PackagesInput): PackageDetail {
  const { levelMark: _own, ...card } = installed.detail
  const levelMark = markOfRows([...table.rows, ...installed.rows], input)
  const { summary, mark } = table.detail
  return {
    ...card,
    ...(levelMark === undefined ? {} : { levelMark }),
    ...(card.summary === undefined && summary !== undefined ? { summary } : {}),
    ...(card.picture === undefined && card.hasPicture === undefined && mark !== undefined ? { mark } : {}),
    members: byType([...table.detail.members, ...installed.detail.members]),
    hasGui: table.detail.hasGui || installed.detail.hasGui
  }
}

/** Every package the registry holds, built-ins first in the shelf's order, then the installed ones (the build's own packets in its list's order, then the ones a person added in the order their origins were added, then the build's listed packages whose origin holds nothing); a name both a built-in and an installed package hold is one card, at the built-in's place. */
export function packagesOf (input: PackagesInput): readonly PackageDetail[] {
  const installed = installedPackages(input)
  const joined = new Set<string>()
  const shelf = builtInPackages(input, new Set(installed.map((each) => each.detail.name))).map((table) => {
    const same = installed.find((each) => each.detail.name === table.detail.name)
    if (same === undefined) return table.detail
    joined.add(same.detail.name)
    return joinedCard(table, same, input)
  })
  return [...shelf, ...installed.filter((each) => !joined.has(each.detail.name)).map((each) => each.detail)]
}

/** The card of a package: what the Info page adds is left out. */
export function toCard (detail: PackageDetail): PackageCard {
  const { description: _description, homepage: _homepage, carries: _carries, ...card } = detail
  return card
}
