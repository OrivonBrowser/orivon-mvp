// The package a site makes of the integrations it offers, as an install plans it: the name it takes, and whether it takes the place of a version another origin holds.
import { holdsName, packageNameOf } from '../../integrations/package-name.js'
import type { FirstManifestApp } from '../../loader/index.js'
import { readsAsTheBrowser } from '../../protocols/resolution/records.js'
import { namedAsBrowser, noPackageName, packageNameHeld, packageNamesUnreadable } from './install-refusals.js'
import type { Refusal } from './install-refusals.js'
import type { IntegrationsService } from './integrations-service.js'
import { holderOfName, liveOriginsOf } from './package-names.js'
import type { PackageNames, PackageRecord } from './package-names.js'
import { mayReplace } from './package-replace.js'
import { siteOf } from './page-rows.js'

/** The package the offering site makes: its name, and the record the install keeps for it once the integrations are added. */
export interface PlanPackage {
  readonly name: string
  readonly record: PackageRecord
  /** The origin whose version of this package the install takes the place of, when a page asked for the next one. */
  readonly replaces?: string
}

/** What the package of an install is read against. */
export interface PackageDeps {
  readonly integrations: Pick<IntegrationsService, 'entries' | 'holdsUnreadable'>
  readonly packageNames: PackageNames
}

/** The most characters a manifest's own name for its package keeps. */
const TITLE_LENGTH = 200

/**
 * The package the site makes of its integrations, or why it may not: its address gives no name, the file of names cannot be used, or another site holds
 * the name. The same site always passes for the name it holds, and a page that asked for the version held passes for it (`mayReplace`). A manifest `id` under the browser's reserved
 * prefix names the package only where the build's list pairs it with this origin; anywhere else the site is named by its address, as for any `id` it may not take.
 */
export function packageOf (deps: PackageDeps, read: FirstManifestApp, askedBy: string | undefined): { readonly ok: true, readonly package: PlanPackage } | { readonly ok: false, readonly refusal: Refusal } {
  const origin = read.canonicalOrigin
  const name = packageNameOf(read.manifest.id, origin, deps.packageNames.paired)
  if (name === undefined) return { ok: false, refusal: noPackageName(origin) }
  if (!deps.packageNames.usable()) return { ok: false, refusal: packageNamesUnreadable() }
  const holder = holderOfName(deps.packageNames, liveOriginsOf(deps.integrations), name)
  const held = !holdsName(holder, origin)
  const replaces = held && holder !== undefined && askedBy !== undefined && mayReplace(deps.packageNames, holder, askedBy) ? holder : undefined
  if (held && replaces === undefined) return { ok: false, refusal: packageNameHeld(name, holder ?? origin, origin) }
  const own = read.manifest.name
  const title = typeof own === 'string' && own.length > 0 ? own.slice(0, TITLE_LENGTH) : siteOf(origin)
  if (readsAsTheBrowser(title)) return { ok: false, refusal: namedAsBrowser(title) }
  const info = read.manifest.package
  return { ok: true, package: { name, record: { origin, name, title, ...(info === undefined ? {} : { info }), ...(askedBy === undefined ? {} : { askedBy, version: read.manifest.version }) }, ...(replaces === undefined ? {} : { replaces }) } }
}

