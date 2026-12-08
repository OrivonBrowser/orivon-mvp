// What the Integrations page asks of the packages: every package as a card for the shelf, one package's Info page, and what a package page shows for a name: the
// package, or the catalogue entries that offer it. The grouping is `packages.ts`; this adds
// what only main can read (the pictures vetted from the files a site pinned, the icons of its integrations, the Web3 Score of its site) and checks the request,
// which is data from a document. Nothing here changes anything.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { addableUrl } from '../../integrations/catalogue-feed.js'
import { isPackageName } from '../../integrations/package-name.js'
import { PACKAGE_LIMITS } from '../../contracts/index.js'
import type { ProtocolDescriptor } from '../../protocols/protocol.js'
import type { LevelFact } from './entry-detail.js'
import type { MarkFacts } from './integration-marks.js'
import { withBuiltInRows } from './installed-icons.js'
import type { InstalledIcons, PackagePicture } from './installed-icons.js'
import type { InternalCaller } from '../pages/internal-ipc.js'
import type { DomainReply } from './integrations-domain.js'
import type { CarriedOffer } from './carried-offers.js'
import type { IntegrationsService } from './integrations-service.js'
import { isUnpackedOrigin } from '../../integrations/unpacked-origin.js'
import { liveOriginsOf } from './package-names.js'
import type { ListedPackage, PackageNames } from './package-names.js'
import { packagesOf, toCard } from './packages.js'
import type { CarriedMember, PackageCard, PackageDetail } from './packages.js'
import type { OfferedCandidate, ScoreLevel } from './catalogue-service.js'
import type { Request } from './request-fields.js'

/** What carries an extension a package's page offers: the site of an installed package. */
export interface CarrierRef { readonly origin: string }

/** What the Integrations domain is given for the packages. */
export interface PackageCommandDeps {
  /** What the shelf of packages and a package's Info page read: the names the sites hold, the protocols the browser serves and the pictures. Without it they are unavailable. */
  readonly packages?: PackageFacts
  /** Adds the extension the declaration `id` of `carrier` carries, asking the install question in the tab that asked. Without it no Info page offers Add. */
  readonly addCarried?: (carrier: CarrierRef, id: string, caller: InternalCaller) => Promise<DomainReply>
}

/** What the shelf and the Info page read of the browser; without it they have none. */
export interface PackageFacts {
  readonly names: Pick<PackageNames, 'of' | 'list'>
  /** The protocols the browser serves without a row (`BUILTIN_PROTOCOLS`). */
  readonly protocols: readonly Pick<ProtocolDescriptor, 'id' | 'schemes' | 'topLevelDomains'>[]
  /** The pictures of the installed packages, vetted from the files their sites pinned. Without it a package is drawn with its tile. */
  readonly picturesFor?: InstalledIcons['picturesFor']
  /** The catalogue entries that offer the package `name`, from the feeds already read. Without it a package nothing installed holds has no candidates. */
  readonly candidatesFor?: (name: string) => Promise<readonly OfferedCandidate[]>
  /** The browser extensions the installed package at `origin` carries in its own files, and whether each is added. Without it no Info page offers Add. */
  readonly carriedFor?: (origin: string) => Promise<readonly CarriedOffer[]>
  /** Whether the build's own list of packets pairs `origin` with a package name: that package's card says the build carries it. Without it no card does. */
  readonly carried?: (origin: string) => boolean
  /** The packages the build's own list of packets pairs with an origin and the profile added, read at each ask: each stays a package while its origin holds nothing. Without it a package exists only while its origin holds a row. */
  readonly listed?: () => readonly ListedPackage[]
}

/**
 * The facts that are the page's own to give: the Web3 Score of a site, the mark each integration wears (a card wears the Web3 mark only when all of its package is Web3, and the Info page the mark of each member), the icons the sites
 * gave their integrations and the folder each unpacked origin is served from.
 */
export interface PackageExtras {
  readonly scoreOf?: (origin: string) => Promise<LevelFact | undefined>
  readonly markOf?: MarkFacts['markOf']
  readonly iconsOf?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
  readonly folderName?: (origin: string) => string | undefined
}

export type PackagesReply =
  | { readonly ok: true, readonly packages: readonly PackageCard[], readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' }

export type PackageReply =
  | { readonly ok: true, readonly package: PackageDetail, readonly level?: LevelFact, readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' | 'not-installed' }

/** A catalogue entry that offers a package this browser does not have: what the person reads before pressing Install. Every field is the catalogue's word. */
export interface PackageCandidate {
  readonly name: string
  readonly summary: string
  /** The entry's address as the feed wrote it: the site's name or a content address. */
  readonly address: string
  /** The name of the catalogue's row, as the person saw it when it was added. */
  readonly catalogue: string
  /** Whether Install can add it: only a site at a name can be added in this build. */
  readonly installable: boolean
  /** The Web3 Score level of its address; absent when it could not be asked, null when no provider rates it. */
  readonly level?: ScoreLevel | null
}

export type FindPackageReply =
  | { readonly ok: true, readonly state: 'installed', readonly package: PackageCard, readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: true, readonly state: 'missing', readonly candidates: readonly PackageCandidate[] }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' }

/** The vetted picture of one package, absent when the name is a built-in's or no package's, the manifest names none, or the file is refused. */
export type PackagePictureReply =
  | { readonly ok: true, readonly picture?: string }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' }

export interface PackageCommands {
  /** Answers `packages`, `package`, `packagePicture`, `findPackage` and `addCarried`; any other request: undefined. */
  readonly handle: (request: Request, caller?: InternalCaller) => Promise<PackagesReply | PackageReply | PackagePictureReply | FindPackageReply | DomainReply | undefined>
}

const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const
const INVALID = { ok: false, reason: 'invalid-request' } as const
/** The longest declaration id a request may carry; an id that names an extension a package offers is far shorter. */
const MAX_CARRIED_ID_LENGTH = 256

/** What was read, or nothing when it could not be: a picture or an icon that fails is a card drawn with its tile, never a shelf that does not come. */
async function readOrNothing<T> (read: () => Promise<T>, what: string): Promise<T | undefined> {
  try {
    return await read()
  } catch (error) {
    console.warn(`[integrations] ${what} were not read: ${String(error)}`)
    return undefined
  }
}

export function packageCommands (service: Pick<IntegrationsService, 'entries' | 'holdsUnreadable' | 'privateSession'>, facts: PackageFacts | undefined, extras: PackageExtras, addCarried?: PackageCommandDeps['addCarried']): PackageCommands {
  /** The pictures the installed packages that hold something here name, by their origins; `only` asks for one origin's. */
  async function picturesOf (only?: string): Promise<ReadonlyMap<string, string> | undefined> {
    if (facts?.picturesFor === undefined) return undefined
    const live = liveOriginsOf(service)
    const named: PackagePicture[] = facts.names.list().flatMap((record) => record.info?.picture === undefined || !live.has(record.origin) || (only !== undefined && record.origin !== only) ? [] : [{ origin: record.origin, title: record.title, path: record.info.picture }])
    if (named.length === 0) return undefined
    const { picturesFor } = facts
    return await readOrNothing(async () => await picturesFor(named, service.entries()), 'the pictures of the installed packages')
  }

  /** The icons of the installed integrations the packages hold, by registry id. */
  async function iconsOf (packages: readonly PackageCard[]): Promise<Readonly<Record<string, string>> | undefined> {
    if (extras.iconsOf === undefined) return undefined
    const shown = new Set(packages.filter((card) => !card.builtIn).flatMap((card) => card.members.flatMap((member) => member.entry ?? [])))
    const entries = service.entries()
    const rows = entries.filter((row) => shown.has(row.id))
    if (rows.length === 0) return undefined
    const read = extras.iconsOf
    const icons = await readOrNothing(async () => await read(withBuiltInRows(rows, entries)), 'the icons of the installed integrations')
    return icons === undefined || icons.size === 0 ? undefined : Object.fromEntries(icons)
  }

  /** Every package; `withPictures` false leaves each picture's data out (a card still says it has one), for a shelf that loads them as they come into view, and `withMarks` false leaves out the verdicts, for a read that draws no card. */
  async function detailsOf (withPictures = true, withMarks = true): Promise<readonly PackageDetail[] | undefined> {
    if (facts === undefined) return undefined
    const pictures = withPictures ? await picturesOf() : undefined
    const { markOf, folderName } = extras
    // A private window adds no packet and draws no package that holds nothing, as it never did: only a package with a row there is one.
    const listed = service.privateSession ? undefined : facts.listed?.()
    return packagesOf({ entries: service.entries(), names: facts.names, protocols: facts.protocols, ...(pictures === undefined ? {} : { pictures }), ...(!withMarks || markOf === undefined ? {} : { markOf }), ...(folderName === undefined ? {} : { folderName }), ...(facts.carried === undefined ? {} : { carried: facts.carried }), ...(listed === undefined ? {} : { listed }) })
  }

  async function pictureReply (request: Request): Promise<PackagePictureReply> {
    if (typeof request.name !== 'string' || request.name.length > PACKAGE_LIMITS.nameLength || !isPackageName(request.name)) return { ok: false, reason: 'invalid-request' }
    const details = await detailsOf(false, false)
    if (details === undefined) return UNAVAILABLE
    const origin = details.find((each) => each.name === request.name && each.hasPicture === true)?.origin
    if (origin === undefined) return { ok: true }
    const picture = (await picturesOf(origin))?.get(origin)
    return picture === undefined ? { ok: true } : { ok: true, picture }
  }

  async function levelOf (origin: string | undefined): Promise<LevelFact | undefined> {
    if (origin === undefined || extras.scoreOf === undefined) return undefined
    const read = extras.scoreOf
    return await readOrNothing(async () => await read(origin), 'the score of the site that offers a package')
  }

  /** The candidates for a name nothing installed holds: none, with no lookup, for a name that is not a package name. */
  async function candidatesOf (name: string): Promise<readonly PackageCandidate[]> {
    if (facts?.candidatesFor === undefined || name.length > PACKAGE_LIMITS.nameLength || !isPackageName(name)) return []
    const { candidatesFor } = facts
    const offered = await readOrNothing(async () => await candidatesFor(name), 'the catalogue entries that offer a package')
    return (offered ?? []).map(({ entry, catalogue, level }): PackageCandidate => ({
      name: entry.name,
      summary: entry.summary,
      address: entry.address,
      catalogue: catalogue.name,
      installable: addableUrl(entry.address) !== undefined,
      ...(level === undefined ? {} : { level })
    }))
  }

  /** What a package carries in its own files, as its site's manifest lists it: none for a built-in, which carries none, and none for a folder loaded for testing. */
  async function offeredBy (found: Pick<PackageDetail, 'builtIn' | 'origin'>): Promise<readonly CarriedOffer[] | undefined> {
    const { origin } = found
    if (found.builtIn || origin === undefined || isUnpackedOrigin(origin) || facts?.carriedFor === undefined) return undefined
    return await facts.carriedFor(origin)
  }

  /** The extensions a package carries in its own files, none when nothing can be read. */
  async function carriesOf (found: PackageDetail): Promise<readonly CarriedMember[] | undefined> {
    const offered = await readOrNothing(async () => await offeredBy(found), 'the extensions a package carries')
    return offered === undefined || offered.length === 0 ? undefined : offered
  }

  /** Adds an extension a package's page offers: the one declaration `id` of the package `name`, which it carries and the browser does not hold yet. */
  async function addReply (request: Request, caller: InternalCaller): Promise<DomainReply> {
    if (typeof request.name !== 'string' || request.name.length > PACKAGE_LIMITS.nameLength || !isPackageName(request.name) || typeof request.id !== 'string' || request.id.length > MAX_CARRIED_ID_LENGTH) return INVALID
    if (service.privateSession) return { ok: false, reason: 'private-session' }
    if (addCarried === undefined) return UNAVAILABLE
    const { name, id } = request
    const held = (await detailsOf(false, false))?.find((each) => each.name === name)
    const carrier: CarrierRef | undefined = held === undefined || held.builtIn || held.origin === undefined ? undefined : { origin: held.origin }
    if (held === undefined || carrier === undefined) return INVALID
    if (facts?.carriedFor === undefined) return UNAVAILABLE
    const offered = await readOrNothing(async () => await offeredBy(held), 'the extensions a package carries')
    return offered?.some((each) => each.id === id && !each.added) === true ? await addCarried(carrier, id, caller) : INVALID
  }

  return {
    handle: async (request, caller) => {
      if (request.type === 'addCarried') return caller === undefined ? UNAVAILABLE : await addReply(request, caller)
      if (request.type === 'packagePicture') return await pictureReply(request)
      if (request.type === 'findPackage') {
        if (typeof request.name !== 'string') return { ok: false, reason: 'invalid-request' }
        const { name } = request
        const all = await detailsOf()
        if (all === undefined) return UNAVAILABLE
        const held = all.find((each) => each.name === name)
        if (held === undefined) return { ok: true, state: 'missing', candidates: await candidatesOf(name) }
        const icons = await iconsOf([held])
        return { ok: true, state: 'installed', package: toCard(held), ...(icons === undefined ? {} : { icons }) }
      }
      if (request.type !== 'packages' && request.type !== 'package') return undefined
      if (request.type === 'package' && (typeof request.name !== 'string' || request.name.length > PACKAGE_LIMITS.nameLength || !isPackageName(request.name))) return { ok: false, reason: 'invalid-request' }
      const details = await detailsOf(request.type !== 'packages' || request.pictures !== false)
      if (details === undefined) return UNAVAILABLE
      if (request.type === 'packages') {
        const cards = details.map(toCard)
        const icons = await iconsOf(cards)
        return { ok: true, packages: cards, ...(icons === undefined ? {} : { icons }) }
      }
      const found = details.find((each) => each.name === request.name)
      if (found === undefined) return { ok: false, reason: 'not-installed' }
      const [level, icons, carries] = await Promise.all([levelOf(found.origin), iconsOf([found]), carriesOf(found)])
      return { ok: true, package: carries === undefined ? found : { ...found, carries }, ...(level === undefined ? {} : { level }), ...(icons === undefined ? {} : { icons }) }
    }
  }
}
