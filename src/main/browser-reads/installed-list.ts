// What `orivon.integrations.installed` answers: the packages the registry holds, each reduced to what a store page shows beside a listing. Nothing
// else of the registry leaves: no grant, no switch, no setting, no order the person chose (the answer is sorted by name).
import type { InstalledPackage, IntegrationType } from '../../contracts/index.js'
import { INTEGRATION_TYPES } from '../../contracts/index.js'
import type { PinRecord } from '../../broker/policy/pin.js'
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
}

const BUNDLE_HASH = /^sha256:([0-9a-f]{64})$/

const TYPE_ORDER: ReadonlyMap<IntegrationType, number> = new Map(INTEGRATION_TYPES.map((type, at) => [type, at]))

/** The distinct types of a package's members, in the order of `INTEGRATION_TYPES`. */
function typesOf (detail: PackageDetail): IntegrationType[] {
  return [...new Set(detail.members.map((member) => member.type))].sort((a, b) => (TYPE_ORDER.get(a) ?? 0) - (TYPE_ORDER.get(b) ?? 0))
}

/** Where a package was fetched from: the content address when the pin names one (a Swarm reference or a CID), else the origin of the site. */
function sourceOf (origin: string, pin: PinFacts | null): string {
  const content = pin?.content
  if (content === undefined) return origin
  return content.via === 'swarm' || content.record === 'bzz' ? `bzz://${content.cid}` : `ipfs://${content.cid}`
}

async function installedOf (detail: PackageDetail, pinOf: InstalledListInput['pinOf']): Promise<InstalledPackage> {
  const common = { package: detail.name, name: detail.title, types: typesOf(detail), members: detail.members.length }
  if (detail.builtIn || detail.origin === undefined) return { ...common, builtIn: true }
  const pin = await pinOf(detail.origin)
  const hash = pin === null ? undefined : BUNDLE_HASH.exec(pin.bundleHash)?.[1]
  return {
    ...common,
    ...(pin === null ? {} : { version: pin.version }),
    ...(hash === undefined ? {} : { sha256: hash }),
    source: sourceOf(detail.origin, pin),
    builtIn: false
  }
}

/** Every package the registry holds, built-ins included, sorted by package name. */
export async function listInstalled (input: InstalledListInput): Promise<readonly InstalledPackage[]> {
  const details = packagesOf({ entries: input.entries, names: input.names, protocols: input.protocols }).slice(0, MAX_PACKAGES)
  const listed = await Promise.all(details.map(async (detail) => await installedOf(detail, input.pinOf)))
  return listed.sort((a, b) => (a.package < b.package ? -1 : a.package > b.package ? 1 : 0))
}
