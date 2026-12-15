// What `orivon.integrations.installed` answers: the packages the registry holds, each reduced to what a store page shows beside a listing. Nothing
// else of the registry leaves: no grant, no switch, no setting, no order the person chose (the answer is sorted by name).
import type { InstalledPackage, IntegrationType } from '../../contracts/index.js'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import { contentCid } from '../../broker/policy/pin.js'
import type { PinRecord } from '../../broker/policy/pin.js'
import type { SchemeClaim } from '../../protocols/scheme-claims.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { packagesOf } from '../integrations/packages.js'
import type { PackageDetail, PackagesInput } from '../integrations/packages.js'

/** The most packages one answer holds. */
const MAX_PACKAGES = 512

/** What the browser pinned for the site that offered a package: the part of its pin the answer reads. */
export type PinFacts = Pick<PinRecord, 'version' | 'bundleHash' | 'content'>

export interface InstalledListInput {
  readonly entries: readonly IntegrationEntry[]
  readonly names: PackagesInput['names']
  readonly protocols: PackagesInput['protocols']
  /** The pin of `origin`, or null when it has none or it cannot be read. Never throws. */
  readonly pinOf: (origin: string) => Promise<PinFacts | null>
  /** The schemes integrations serve now, in the order they were claimed: what says which scheme an address of some content is written under. */
  readonly claims: readonly SchemeClaim[]
  /** The sites, as a claim names the site that offered it (`by.site`), that the build's own packets are added from: the integrations they bring came with the browser, so what they serve is the browser's own. */
  readonly shippedSites: ReadonlySet<string>
}

const BUNDLE_HASH = /^sha256:([0-9a-f]{64})$/

const TYPE_ORDER: ReadonlyMap<IntegrationType, number> = new Map(INTEGRATION_TYPES.map((type, at) => [type, at]))

/** The distinct types of a package's members, in the order of `INTEGRATION_TYPES`. */
function typesOf (detail: PackageDetail): IntegrationType[] {
  return [...new Set(detail.members.map((member) => member.type))].sort((a, b) => (TYPE_ORDER.get(a) ?? 0) - (TYPE_ORDER.get(b) ?? 0))
}

/**
 * Where a package was fetched from: the address of its content when the pin names one and the browser's own reader of that record type serves a scheme for it (the first such
 * claim, in the order they were claimed, that is not held for one site's pages alone), else the origin of the site. The browser's own reader is one the browser carries, or one
 * of the packets its build adds (`shipped`, the sites they come from); a claim any other site offered is never the source: an integration a person installed names no package's address.
 */
function sourceOf (origin: string, pin: PinFacts | null, claims: readonly SchemeClaim[], shipped: ReadonlySet<string>): string {
  const content = pin?.content
  if (content === undefined) return origin
  const claim = claims.find((each) => each.identity === content.type && each.onlyFrom === undefined && (each.by.site === undefined || shipped.has(each.by.site)))
  return claim === undefined ? origin : `${claim.scheme}://${contentCid(content)}`
}

async function installedOf (detail: PackageDetail, pinOf: InstalledListInput['pinOf'], claims: readonly SchemeClaim[], shipped: ReadonlySet<string>): Promise<InstalledPackage> {
  const common = { package: detail.name, name: detail.title, types: typesOf(detail), members: detail.members.length }
  if (detail.builtIn || detail.origin === undefined) return { ...common, builtIn: true }
  const pin = await pinOf(detail.origin)
  const hash = pin === null ? undefined : BUNDLE_HASH.exec(pin.bundleHash)?.[1]
  return {
    ...common,
    ...(pin === null ? {} : { version: pin.version }),
    ...(hash === undefined ? {} : { sha256: hash }),
    source: sourceOf(detail.origin, pin, claims, shipped),
    builtIn: false
  }
}

/** Every package the registry holds, built-ins included, sorted by package name. */
export async function listInstalled (input: InstalledListInput): Promise<readonly InstalledPackage[]> {
  const details = packagesOf({ entries: input.entries, names: input.names, protocols: input.protocols }).slice(0, MAX_PACKAGES)
  const listed = await Promise.all(details.map(async (detail) => await installedOf(detail, input.pinOf, input.claims, input.shippedSites)))
  return listed.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0))
}
