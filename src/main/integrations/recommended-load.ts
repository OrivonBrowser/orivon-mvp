// The load order the browser recommends: the order a fresh profile has among the rows that are the browser's own, the built-in ones and those of the packages the build
// carries. Worked out from the registry's rows by the same placement a row takes when it is added (`landingIndex`), so the order the page offers to restore is the one a new
// profile gets, and no package or row is named here. A row the person installed is no part of it.
import { declaredPosition, landingIndex, placeOf } from '../../integrations/load-rows.js'
import type { IntegrationEntry } from '../../integrations/registry-model.js'
import { BUILTIN_ROW_IDS, loadTableOf } from '../../protocols/resolution/load-order.js'
import type { ListedPackage } from './package-names.js'

/** What tells which rows the build carries and the order its list gives them: the same two questions the packages' cards read (`PackageFacts`). */
export interface CarriedList {
  /** Whether the build's own list pairs `origin` with a package. Absent: none is. */
  readonly carried?: (origin: string) => boolean
  /** The packages the build lists, in the order it lists them. Absent: the registry's order is the listing's. */
  readonly listed?: () => readonly ListedPackage[]
}

/**
 * The ids, as the load order's table names its rows, of the rows a fresh profile holds among the built-in rows and the rows of the carried packages that `entries` has now,
 * in that order: the owner's own record, the carried rows that are tried first, those tried after them, then the web servers. Packages are taken in the order the build lists
 * them, and the rows of one in the order its declaration lists them.
 */
export function recommendedLoadOrder (entries: readonly IntegrationEntry[], packages: CarriedList): readonly string[] {
  const table = loadTableOf(entries)
  const idOf = new Map(table.map(({ row, source }) => [source, row.id]))
  const origins = packages.listed?.().map((each) => each.origin) ?? []
  const listedAt = (entry: IntegrationEntry): number => {
    const at = entry.origin === undefined ? -1 : origins.indexOf(entry.origin)
    return at < 0 ? Number.MAX_SAFE_INTEGER : at
  }
  const builtIn = (id: string): number => (BUILTIN_ROW_IDS as readonly string[]).indexOf(id)
  const own = table.filter(({ source }) => source.builtIn).sort((a, b) => builtIn(a.row.id) - builtIn(b.row.id)).map(({ source }) => source)
  const brought = table.map((each) => each.source)
    .filter((source) => !source.builtIn && source.origin !== undefined && packages.carried?.(source.origin) === true)
    .sort((a, b) => listedAt(a) - listedAt(b) || declaredPosition(a) - declaredPosition(b))
  const fresh = [...own]
  for (const source of brought) fresh.splice(landingIndex(fresh, source.key, placeOf(source) ?? 'late'), 0, source)
  return fresh.flatMap((source) => idOf.get(source) ?? [])
}
