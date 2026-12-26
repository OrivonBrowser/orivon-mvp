// Which origin holds which package name on this profile. A package is the one origin that offers a manifest and its name is the manifest's `id`
// (`src/integrations/package-name.ts`), so the first origin to install a name keeps it until it holds nothing here any more. The record of each
// origin (its name, the manifest's own name for it and the `package` block it served) is kept beside the registry in `package-names.json`, since an
// origin whose integrations all run from their declaration pins no manifest to read it from. A record is read against the registry: it counts only
// while its origin still holds a row, so removing the last integration of a package frees its name with no step of its own. A file this build cannot
// use as a whole, or an entry of it that it cannot read, makes the store unusable (`usable`): the name an entry held would be forgotten otherwise, so
// no package is added until the person has dealt with the file. Only bytes that are not JSON start an empty list, once their copy is kept. A name under the
// reserved prefix is an origin's only where the build's list pairs the two (`paired`); a record of such a name that the list no longer pairs is forgotten. The list's own pairs
// (`listed`), those the profile has added, are no record of this file: such a package is still a package while its origin holds nothing (`packages.ts`).
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { writeFileBehind } from '../../broker/adapters/write-behind.js'
import { originFromUrl } from '../../broker/policy/origin.js'
import { PACKAGE_LIMITS } from '../../contracts/index.js'
import type { PackageInfo } from '../../contracts/index.js'
import { isPackageName, isReservedPackageName, reversedHost } from '../../integrations/package-name.js'
import type { PairedNames } from '../../integrations/package-name.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { isReservedOrigin } from '../../integrations/reserved-origin.js'
import { readPackage } from '../../loader/manifest/package-info.js'
import { noteProblem } from '../diagnostics/problem-hook.js'
import { MAX_ROWS } from './entry-codec.js'
import type { IntegrationsService } from './integrations-service.js'
import { noteStore, prefixed } from './kept-stores.js'
import { INTEGRATIONS_DIR, isRecord, readStoredFile, startsEmpty } from './stored-file.js'
import type { Log } from './stored-file.js'
import { MAX_VERSION_LENGTH } from '../../loader/manifest/manifest.js'

export const PACKAGE_NAMES_FILE = 'package-names.json'

const VERSION = 1
const LIST_KEY = 'packages'
/** The longest `Manifest.name` the loader reads. */
const MAX_TITLE = 200
const AREA = 'package-names'
/** The members of a `package` block that `complete` fills: what a card says of the package and the page it opens. The declaration that draws the page (`guiHost`) comes only with the page, below. */
const COMPLETED = ['summary', 'gui'] as const

/** What one origin offers as a package, as the manifest it served said so when the person added it or updated it. */
export interface PackageRecord {
  readonly origin: string
  readonly name: string
  /** The manifest's own name for the package: self-asserted, so a page shows it as claimed. */
  readonly title: string
  readonly info?: PackageInfo
  /** The origin of the page that asked for the version this record describes, when a page did: the one page that may ask for its next version. */
  readonly askedBy?: string
  /** The manifest's `version` when the record was kept: what an update from a page says it moves on from. */
  readonly version?: string
}

/** A package the build's list of packets pairs with an origin: read from the list itself, so it holds with no record of this file and whatever its origin holds. */
export interface ListedPackage {
  readonly name: string
  readonly origin: string
  /** The manifest's own name for the package, as the build embedded it; absent when it embedded none. */
  readonly title?: string
  /** The manifest's one-line summary of the package, as the build embedded it. */
  readonly summary?: string
  /** The manifest's longer words for the package, which its page shows before it is added. */
  readonly description?: string
}

export interface PackageNames {
  /** False while the file is there and cannot be used: nothing is kept, and an install that would name a package is refused. */
  readonly usable: () => boolean
  /** The records held, oldest first, whether or not their origin holds anything now. */
  readonly list: () => readonly PackageRecord[]
  /** The record of `origin`. */
  readonly of: (origin: string) => PackageRecord | undefined
  /** Whether the build's own list pairs a name under the reserved prefix with an origin: the only way an installed manifest holds one. */
  readonly paired: PairedNames
  /** The packages the build's list pairs with an origin that the profile has added, in the list's order, whether or not their origin holds anything now. Read at each ask. */
  readonly listed: () => readonly ListedPackage[]
  /**
   * Keeps `record` as the one of its origin, in place of the name the origin had, and drops the records of origins `live` says hold nothing. An origin that holds
   * something keeps the page that asked for its version (`askedBy`) and the version it was then: whoever asks for the same address later takes neither over.
   * Returns what undoes this origin's change, or undefined when nothing was kept: the file cannot be used or written, this is a private session, the record is
   * not one a package may have, or another origin that holds something has its name.
   */
  readonly keep: (record: PackageRecord, live: (origin: string) => boolean) => (() => void) | undefined
  /**
   * Gives the record of `origin` the summary and the page (`gui`) that `block` has and the record's own block lacks, and with the page the declaration that draws it (`guiHost`), and nothing else: a member the record holds
   * stays as it is, a record that holds a page of its own takes no declaration for it, the name, title, version and the page that asked for it stay, and no other record changes. A private session holds the change in memory and writes nothing. Returns whether the record changed.
   */
  readonly complete: (origin: string, block: PackageInfo) => boolean
}

export interface PackageNamesOptions {
  /** The profile folder; absent, the list is held in memory only. */
  readonly userData: string | undefined
  /** False for a private session: it adds no package, so it writes nothing. Default true. */
  readonly writable?: boolean
  /** The names the build's own list pairs with an origin. Absent, none: no manifest holds a name under the reserved prefix. */
  readonly paired?: PairedNames
  /** The packages the build's list pairs with an origin that the profile has added (`paired` says the same pairs as a question), read at each ask. Absent, none. */
  readonly listed?: () => readonly ListedPackage[]
  readonly log?: Log
}

/** The `package` block of a record, read as a manifest's is: a block that does not read makes the record unreadable. */
function infoOf (value: unknown): { readonly ok: boolean, readonly info?: PackageInfo } {
  if (value === undefined) return { ok: true }
  try {
    const read = readPackage({ package: value })
    return read.info === undefined || read.ignored.length > 0 ? { ok: false } : { ok: true, info: read.info }
  } catch {
    return { ok: false }
  }
}

/** `record` as it is kept beside `held`, the record the same origin holds now: the page that asked for the held version stays the one that asked, and one that asks later gains no claim. */
function asHeld (record: PackageRecord, held: PackageRecord | undefined): PackageRecord {
  if (held === undefined) return record
  return { origin: record.origin, name: record.name, title: record.title, ...(record.info === undefined ? {} : { info: record.info }), ...(held.askedBy === undefined ? {} : { askedBy: held.askedBy }), ...(held.version === undefined ? {} : { version: held.version }) }
}

/** The record an entry of the file says, or undefined when it is not one a package may have: a name under the reserved prefix only with the origin the build pairs it with. */
function readRecord (value: unknown, paired: PairedNames): PackageRecord | undefined {
  if (!isRecord(value)) return undefined
  const { origin, name, title } = value
  if (typeof origin !== 'string' || originFromUrl(origin) !== origin) return undefined
  if (typeof name !== 'string' || !isPackageName(name) || (isReservedPackageName(name) && !paired(name, origin))) return undefined
  if (typeof title !== 'string' || title.length === 0 || title.length > MAX_TITLE) return undefined
  const info = infoOf(value.info)
  const { askedBy } = value
  if (askedBy !== undefined && (typeof askedBy !== 'string' || originFromUrl(askedBy) !== askedBy)) return undefined
  const { version } = value
  if (version !== undefined && (typeof version !== 'string' || version.length === 0 || version.length > MAX_VERSION_LENGTH)) return undefined
  return info.ok ? { origin, name, title, ...(info.info === undefined ? {} : { info: info.info }), ...(askedBy === undefined ? {} : { askedBy }), ...(version === undefined ? {} : { version }) } : undefined
}

interface Opened {
  readonly records: readonly PackageRecord[]
  readonly usable: boolean
}

/**
 * An entry of a name under the reserved prefix that the build's list no longer pairs with its origin (a build that carries fewer packages than the one that wrote it): the entry is
 * forgotten, and the origin is named as any other site's. It never holds the name, so no origin gains one by it.
 */
function unlisted (item: unknown, paired: PairedNames): boolean {
  return isRecord(item) && typeof item.name === 'string' && typeof item.origin === 'string' && isReservedPackageName(item.name) && !paired(item.name, item.origin)
}

function open (path: string, log: Log, paired: PairedNames): Opened {
  const read = readStoredFile(path, VERSION, log, { list: LIST_KEY, ownNote: true })
  const noted = { area: AREA, what: 'The names of packages' }
  if (read.kind === 'absent') return { records: [], usable: true }
  if (read.kind === 'unreadable') {
    noteStore(noted, read, 0, PACKAGE_NAMES_FILE)
    return { records: [], usable: startsEmpty(read) }
  }
  const items = (read.file[LIST_KEY] as unknown[]).filter((item) => !unlisted(item, paired))
  const records = items.map((item) => readRecord(item, paired))
  const names = new Set<string>()
  const origins = new Set<string>()
  const usable = items.length <= MAX_ROWS && records.every((record) => {
    if (record === undefined || names.has(record.name) || origins.has(record.origin)) return false
    names.add(record.name)
    origins.add(record.origin)
    return true
  })
  if (!usable) {
    log(`[${AREA}] ${PACKAGE_NAMES_FILE} holds an entry this build cannot read, a name twice or too many entries, so no package is added until it is moved out of the profile folder`)
    noteProblem({ area: AREA, summary: 'The names of packages: an entry of the file cannot be read, repeats a name or an origin, or the file holds more than Orivon keeps, so no package is added until the file is moved out of the profile folder and Orivon is restarted.', code: 'blocked', detail: PACKAGE_NAMES_FILE })
    return { records: [], usable: false }
  }
  return { records: records as PackageRecord[], usable: true }
}

/** The pairs the build's list gives, each as a package may have it: a name under the reserved prefix, the origin as it is written canonically and none of the browser's own, a title, summary and description only where a record could hold them, and each name and origin once. */
function readListed (listed: readonly ListedPackage[] | undefined): readonly ListedPackage[] {
  const names = new Set<string>()
  const origins = new Set<string>()
  return (listed ?? []).flatMap(({ name, origin, title, summary, description }): ListedPackage[] => {
    if (!isPackageName(name) || !isReservedPackageName(name) || originFromUrl(origin) !== origin || isReservedOrigin(origin) || names.has(name) || origins.has(origin)) return []
    names.add(name)
    origins.add(origin)
    const fits = (text: string | undefined, most: number): text is string => text !== undefined && text.length > 0 && text.length <= most
    return [{ name, origin, ...(fits(title, MAX_TITLE) ? { title } : {}), ...(fits(summary, PACKAGE_LIMITS.summaryLength) ? { summary } : {}), ...(fits(description, PACKAGE_LIMITS.descriptionLength) ? { description } : {}) }]
  })
}

export function createPackageNames (options: PackageNamesOptions): PackageNames {
  const log = prefixed(options.log ?? ((message: string) => { console.warn(message) }), AREA)
  const path = options.userData === undefined ? undefined : join(options.userData, INTEGRATIONS_DIR, PACKAGE_NAMES_FILE)
  const paired: PairedNames = options.paired ?? (() => false)
  const opened = path === undefined ? { records: [], usable: true } : open(path, log, paired)
  const writable = options.writable !== false
  const { usable } = opened
  let held: readonly PackageRecord[] = opened.records

  const save = (next: readonly PackageRecord[]): boolean => {
    if (path !== undefined) {
      try {
        mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
        writeFileBehind(path, JSON.stringify({ version: VERSION, [LIST_KEY]: next }))
      } catch (error) {
        log(`[${AREA}] the names of packages could not be saved: ${String(error)}`)
        return false
      }
    }
    held = next
    return true
  }

  return {
    usable: () => usable,
    list: () => held,
    of: (origin) => held.find((record) => record.origin === origin),
    paired,
    listed: () => readListed(options.listed?.()),
    keep: (record, live) => {
      if (!usable || !writable) return undefined
      const checked = readRecord(asHeld(record, live(record.origin) ? held.find((other) => other.origin === record.origin) : undefined), paired)
      if (checked === undefined || held.some((other) => other.origin !== checked.origin && other.name === checked.name && live(other.origin))) return undefined
      const prior = held.find((other) => other.origin === checked.origin)
      if (!save([...held.filter((other) => other.origin !== checked.origin && live(other.origin)), checked])) return undefined
      // The undo may run after others have kept records of their own, so it puts back or drops this origin's record alone.
      return () => {
        if (held.find((other) => other.origin === checked.origin) !== checked) return
        const others = held.filter((other) => other !== checked)
        save(prior === undefined || others.some((other) => other.name === prior.name) ? others : [...others, prior])
      }
    },
    complete: (origin, block) => {
      const record = held.find((other) => other.origin === origin)
      if (!usable || record === undefined) return false
      const taken: Array<typeof COMPLETED[number] | 'guiHost'> = COMPLETED.filter((key) => record.info?.[key] === undefined && block[key] !== undefined)
      // The page and its drawing declaration are one block: a record that kept its own page, or that left out the declaration, keeps it so, and a build never names a host for a page its publisher drew another way.
      if (taken.includes('gui') && block.guiHost !== undefined && record.info?.guiHost === undefined) taken.push('guiHost')
      if (taken.length === 0) return false
      const completed = readRecord({ ...record, info: { ...record.info, ...Object.fromEntries(taken.map((key) => [key, block[key]])) } }, paired)
      if (completed === undefined) return false
      const next = held.map((other) => other === record ? completed : other)
      if (!writable) held = next
      else if (!save(next)) return false
      return true
    }
  }
}

/** Every origin that holds something in the registry now: a row of an installed integration, a copy of an extension it carried, or one a row this build cannot read may be the origin's. */
export interface LiveOrigins {
  readonly has: (origin: string) => boolean
  /** The origins the readable rows name. */
  readonly list: () => readonly string[]
}

/** The site a row came from: an installed integration's origin, or the site that carried an extension. A widget is a page of its site, not an integration, and a package of the browser's own is no site. */
export function originOfRow (entry: IntegrationEntry): string | undefined {
  const origin = entry.builtIn || entry.widget !== undefined ? undefined : entry.origin ?? entry.carrier?.origin
  return origin === undefined || isReservedOrigin(origin) ? undefined : origin
}

export function liveOriginsOf (integrations: Pick<IntegrationsService, 'entries' | 'holdsUnreadable'>): LiveOrigins {
  const origins = (): readonly string[] => [...new Set(integrations.entries().flatMap((entry) => originOfRow(entry) ?? []))]
  return { has: (origin) => origins().includes(origin) || integrations.holdsUnreadable(origin), list: origins }
}

/** The name `origin` offers on this profile: the one it was added under, or, for an origin added before names were kept, its reversed host. */
export const nameOfOrigin = (names: Pick<PackageNames, 'of'>, origin: string): string | undefined => names.of(origin)?.name ?? reversedHost(origin)

/** The origin that holds `name`: the first origin that holds something now and offers it. */
export function holderOfName (names: Pick<PackageNames, 'of' | 'list'>, live: LiveOrigins, name: string): string | undefined {
  const candidates = [...new Set([...names.list().map((record) => record.origin), ...live.list()])]
  return candidates.find((origin) => live.has(origin) && nameOfOrigin(names, origin) === name)
}
