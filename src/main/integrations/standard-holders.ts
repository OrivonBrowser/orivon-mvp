// How many sites and integrations hold a grant of a standard the person switched off, for the Standards list. The broker refuses every code of an off
// standard, so a grant held for one serves nothing; this counts them so the row says what the switch did, and it counts only for a standard that is off.
// Pure over what the browser holds; the page draws the number and decides nothing.
import type { PageList, PageRow, StandardHolders } from './page-rows.js'

/** One holder of code grants and the codes it holds at least one group of. */
export interface HolderCodes {
  readonly kind: 'site' | 'integration'
  readonly codes: readonly string[]
}

/** What the count reads of the browser. */
export interface HoldersFacts {
  /** Every site and integration that holds a code grant now. */
  readonly held: () => readonly HolderCodes[]
  /** The code of the module that defines a held code (a profile of it or a lower minor too), or undefined for a code no module describes. */
  readonly moduleOf: (code: string) => string | undefined
}

/** What the holders are read from: each of them as the browser keeps it, a site by its origin in the broker's ledger and an integration by its grant record. */
export interface HoldersSources {
  /** The origins of the sites the browser knows. */
  readonly origins: () => readonly string[]
  /** The codes a site holds at least one group of. */
  readonly siteCodes: (origin: string) => readonly string[]
  /** What each integration with a grant record was given, by code. */
  readonly integrationUses: () => ReadonlyArray<ReadonlyArray<{ readonly code: string, readonly groups: readonly string[] }>>
  readonly moduleOf: HoldersFacts['moduleOf']
}

/** `HoldersFacts` over the browser's records: a site counts only while it holds a group, an integration only for a code it was given a group of. */
export function holdersFactsOf (sources: HoldersSources): HoldersFacts {
  return {
    held: () => [
      ...sources.origins().map((origin) => ({ kind: 'site' as const, codes: sources.siteCodes(origin) })),
      ...sources.integrationUses().map((uses) => ({ kind: 'integration' as const, codes: uses.filter((use) => use.groups.length > 0).map((use) => use.code) }))
    ],
    moduleOf: sources.moduleOf
  }
}

/** The holders of the standard `moduleCode`, or undefined when none holds a grant of it. */
export function holdersOf (moduleCode: string, held: readonly HolderCodes[], moduleOf: HoldersFacts['moduleOf']): StandardHolders | undefined {
  const of = (kind: HolderCodes['kind']): number => held.filter((holder) => holder.kind === kind && holder.codes.some((code) => moduleOf(code) === moduleCode)).length
  const sites = of('site')
  const integrations = of('integration')
  return sites + integrations === 0 ? undefined : { sites, integrations }
}

/**
 * `list` with `held` on each standard row that is off and has holders. `isOff` says whether the person switched the standard off, read at the same moment as the
 * rows, so a switch the person just moved is the one counted. A list with no standard off reads no grant at all, and one whose grants cannot be read counts none.
 */
export function withStandardHolders (list: PageList, facts: HoldersFacts, isOff: (moduleCode: string) => boolean): PageList {
  const off = (row: PageRow): row is PageRow & { readonly code: string } => row.type === 'standard' && row.code !== undefined && isOff(row.code)
  if (!list.rows.some(off)) return list
  let held: readonly HolderCodes[]
  try {
    held = facts.held()
  } catch (error) {
    // A count that cannot be read is no count: the list still comes, and the broker refuses the codes whatever the row says.
    console.warn(`[integrations] the holders of the standards that are off were not counted: ${String(error)}`)
    return list
  }
  return {
    ...list,
    rows: list.rows.map((row) => {
      const holders = off(row) ? holdersOf(row.code, held, facts.moduleOf) : undefined
      return holders === undefined ? row : { ...row, held: holders }
    })
  }
}
