// What an install takes in place of its test hosts for an integration the build itself carries. The vectors those hosts run prove a fact about
// the build's own bytes, so the build's tests prove it (`test/integrations/e2e-packet-checks.test.ts`); the install of a person's Add, an update
// and a Try again keep every check. What reads only the declaration, the files or the profile still runs here as it does for any install.
// Nor is a node asked about the contracts a name resolver it carries declares (`checkNameContracts`): the signing sheet checks them again each time.
import type { Integration } from '../../contracts/index.js'

/**
 * Which declarations of which site the build carries. Given only to the pre-install's runner
 * (`InstallRunDeps.carriedByBuild`, set by `../preinstalled/start.ts` for the packages the build carries): the install a person's Add, an update, a Try again or a page's request takes never has it.
 */
export interface CarriedByBuild {
  /** Whether the declaration `id` of the site at `origin` is one the build carries. */
  readonly has: (origin: string, id: string) => boolean
}

/** The question over `declarations`, the integrations the packet of `origin` lists as its checked files declare them. */
export function cameWithBuildOf (origin: string, declarations: readonly Integration[]): CarriedByBuild {
  return { has: (site, id) => site === origin && declarations.some((declaration) => declaration.id === id) }
}

/** Whether the declaration `id` of `origin` is held to the checks of an integration the build carries, rather than every check a person's install runs. */
export function isCarriedByBuild (carried: CarriedByBuild | undefined, origin: string, id: string): boolean {
  return carried?.has(origin, id) === true
}
