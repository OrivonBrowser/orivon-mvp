// What the Integrations page asks of the packages: every package as a card for the shelf, and one package's Info page. The grouping is `packages.ts`; this adds
// what only main can read (the pictures vetted from the files a site pinned, the icons of its integrations, the Web3 Score of its site) and checks the request,
// which is data from a document. Nothing here changes anything.
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isPackageName } from '../../integrations/package-name.js'
import { PACKAGE_LIMITS } from '../../contracts/index.js'
import type { ProtocolDescriptor } from '../../protocols/protocol.js'
import type { LevelFact } from './entry-detail.js'
import type { InstalledIcons, PackagePicture } from './installed-icons.js'
import type { IntegrationsService } from './integrations-service.js'
import { liveOriginsOf } from './package-names.js'
import type { PackageNames } from './package-names.js'
import { packagesOf, toCard } from './packages.js'
import type { PackageCard, PackageDetail } from './packages.js'
import type { Request } from './request-fields.js'

/** What the shelf and the Info page read of the browser; without it they have none. */
export interface PackageFacts {
  readonly names: Pick<PackageNames, 'of' | 'list'>
  /** The protocols the browser serves without a row (`BUILTIN_PROTOCOLS`). */
  readonly protocols: readonly Pick<ProtocolDescriptor, 'id' | 'schemes' | 'topLevelDomains'>[]
  /** The pictures of the installed packages, vetted from the files their sites pinned. Without it a package is drawn with its tile. */
  readonly picturesFor?: InstalledIcons['picturesFor']
}

/** The facts that are the page's own to give: the Web3 Score of a site, and the icons the sites gave their integrations. */
export interface PackageExtras {
  readonly scoreOf?: (origin: string) => Promise<LevelFact | undefined>
  readonly iconsOf?: (entries: readonly IntegrationEntry[]) => Promise<ReadonlyMap<string, string>>
}

export type PackagesReply =
  | { readonly ok: true, readonly packages: readonly PackageCard[], readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' }

export type PackageReply =
  | { readonly ok: true, readonly package: PackageDetail, readonly level?: LevelFact, readonly icons?: Readonly<Record<string, string>> }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' | 'not-installed' }

/** The vetted picture of one package, absent when the name is a built-in's or no package's, the manifest names none, or the file is refused. */
export type PackagePictureReply =
  | { readonly ok: true, readonly picture?: string }
  | { readonly ok: false, readonly reason: 'unavailable' | 'invalid-request' }

export interface PackageCommands {
  /** Answers `packages`, `package` and `packagePicture`; any other request: undefined. */
  readonly handle: (request: Request) => Promise<PackagesReply | PackageReply | PackagePictureReply | undefined>
}

const UNAVAILABLE = { ok: false, reason: 'unavailable' } as const

/** What was read, or nothing when it could not be: a picture or an icon that fails is a card drawn with its tile, never a shelf that does not come. */
async function readOrNothing<T> (read: () => Promise<T>, what: string): Promise<T | undefined> {
  try {
    return await read()
  } catch (error) {
    console.warn(`[integrations] ${what} were not read: ${String(error)}`)
    return undefined
  }
}

export function packageCommands (service: Pick<IntegrationsService, 'entries' | 'holdsUnreadable'>, facts: PackageFacts | undefined, extras: PackageExtras): PackageCommands {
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
    const rows = service.entries().filter((row) => shown.has(row.id))
    if (rows.length === 0) return undefined
    const read = extras.iconsOf
    const icons = await readOrNothing(async () => await read(rows), 'the icons of the installed integrations')
    return icons === undefined || icons.size === 0 ? undefined : Object.fromEntries(icons)
  }

  /** Every package; `withPictures` false leaves each picture's data out (a card still says it has one), for a shelf that loads them as they come into view. */
  async function detailsOf (withPictures = true): Promise<readonly PackageDetail[] | undefined> {
    if (facts === undefined) return undefined
    const pictures = withPictures ? await picturesOf() : undefined
    return packagesOf({ entries: service.entries(), names: facts.names, protocols: facts.protocols, ...(pictures === undefined ? {} : { pictures }) })
  }

  async function pictureReply (request: Request): Promise<PackagePictureReply> {
    if (typeof request.name !== 'string' || request.name.length > PACKAGE_LIMITS.nameLength || !isPackageName(request.name)) return { ok: false, reason: 'invalid-request' }
    const details = await detailsOf(false)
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

  return {
    handle: async (request) => {
      if (request.type === 'packagePicture') return await pictureReply(request)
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
      const [level, icons] = await Promise.all([levelOf(found.origin), iconsOf([found])])
      return { ok: true, package: found, ...(level === undefined ? {} : { level }), ...(icons === undefined ? {} : { icons }) }
    }
  }
}
