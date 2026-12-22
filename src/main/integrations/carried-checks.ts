// What an install takes in place of its test hosts for an integration the build itself carries. The vectors those hosts run prove a fact about
// the build's own bytes, so the build's tests prove it (`test/integrations/e2e-packet-checks.test.ts`); the install of a person's Add, an update
// and a Try again keep every check. What reads only the declaration, the files or the profile still runs here as it does for any install.
// Nor is a node asked about the contracts a name resolver it carries declares (`checkNameContracts`): the signing sheet checks them again each time.
// The one value the hosts' answers gave that the browser needs is the description each Address list is pinned under: the build declares it.
import type { Integration, StandardCode } from '../../contracts/index.js'

/** What an Address list answers to `describe` for a coin: the one path template it derives at (with the spelling of the coin's key, when it names one), or that it only shows addresses. */
export type ListAnswer =
  | { readonly kind: 'derivation', readonly pathTemplate: string, readonly format?: string }
  | { readonly kind: 'fixed' }

/** The description the build declares for the Address list `declarationId` of its package, for the coin `code`; undefined when it declares none. */
export type ListDescriber = (declarationId: string, code: StandardCode) => ListAnswer | undefined

/**
 * Which declarations of which site the build carries, and what it declares in place of what their hosts would answer. Given only to the pre-install's runner
 * (`InstallRunDeps.carriedByBuild`, set by `../preinstalled/start.ts` for the packages the build carries): the install a person's Add, an update, a Try again or a page's request takes never has it.
 */
export interface CarriedByBuild {
  /** Whether the declaration `id` of the site at `origin` is one the build carries. */
  readonly has: (origin: string, id: string) => boolean
  readonly describe: ListDescriber
}

/** What the checks of one declaration take when it came with the build (`ConformanceDeps.carried`): its test hosts are not started and no node is asked about its contracts. */
export interface CarriedChecks {
  readonly describe: ListDescriber
}

/** The question over `declarations`, the integrations the packet of `origin` lists as its checked files declare them, with what the packet declares of its Address lists' descriptions. */
export function cameWithBuildOf (origin: string, declarations: readonly Integration[], describe: ListDescriber | undefined): CarriedByBuild {
  return { has: (site, id) => site === origin && declarations.some((declaration) => declaration.id === id), describe: describe ?? (() => undefined) }
}

/** The checks `declaration` of `origin` is held to: undefined for every one a person's install runs, and the carried ones for an integration the build carries. */
export function carriedChecksOf (carried: CarriedByBuild | undefined, origin: string, id: string): CarriedChecks | undefined {
  return carried?.has(origin, id) === true ? { describe: carried.describe } : undefined
}
