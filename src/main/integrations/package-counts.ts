// Which installed packages the usage statistics count: those a page of a Featured app asked the browser to add (`orivon.integrations.install`),
// that are still installed. Package names are the manifest's `id`, public by nature once a store lists them; a package added any other way (a typed
// address, "Add from a site...", a built-in) is never counted, and neither is its name kept. The asking page is the one origin `PackageRecord.askedBy`
// holds, written when the install keeps the package's record; a page that asks for a package already held takes no claim on it. Pure over what it is handed.
import { isPackageName, isReservedPackageName } from '../../integrations/package-name.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { featuredOrigins } from './featured-origins.js'
import { originOfRow } from './package-names.js'
import type { PackageNames } from './package-names.js'

export interface PackageCountsSource {
  readonly entries: readonly IntegrationEntry[]
  /** Undefined while the names are not published yet: nothing is counted. */
  readonly names: Pick<PackageNames, 'list'> | undefined
}

/** The names of the installed packages that were added through a Featured app's page, sorted. A package whose origin holds no row any more is not installed. */
export function reportablePackages (source: PackageCountsSource, origins: ReadonlySet<string> = featuredOrigins()): readonly string[] {
  if (source.names === undefined) return []
  const live = new Set(source.entries.flatMap((entry) => originOfRow(entry) ?? []))
  const found = new Set<string>()
  for (const record of source.names.list()) {
    if (record.askedBy === undefined || !origins.has(record.askedBy) || !live.has(record.origin)) continue
    if (isPackageName(record.name) && !isReservedPackageName(record.name)) found.add(record.name)
  }
  return [...found].sort()
}
