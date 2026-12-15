// What a profile's choices need to know of the sites a build adds at its first start: where each one's integrations are added from, and which declarations. Published by the
// install (`../install/integration-install-subsystem.ts`) as `ctx.preinstalledAdds`, from the build's own list, so a choice held under an older name is read without waiting
// for the site's rows to be added. It also says which protocol rows of those declarations are the build's own (`AddedByBuild`).
import type { Integration } from '../../contracts/index.js'

export interface PreinstalledAdd {
  /** The origin the site's integrations are added from: a row's id is this, `#`, and the declaration's id. */
  readonly origin: string
  /** The ids of the declarations the build adds from the site. */
  readonly ids: readonly string[]
}

/**
 * Whether the build's own pre-install adds a protocol row for `scheme` from the declaration `declarationId` of the site `origin`: the packet it carries lists that scheme for that declaration.
 * What the build adds from its own files is the browser's own, so such a row is not held back for what the system does with the scheme's links (`scheme-holder.ts`); a row a person adds,
 * an update's new row, and a scheme the packet does not list are not the build's.
 */
export type AddedByBuild = (origin: string, declarationId: string, scheme: string) => boolean

/** The question over `declarations`, the integrations the packet of `origin` lists as its checked files declare them: protocol rows of their schemes, and no others, are the build's. */
export function addedByBuildOf (origin: string, declarations: readonly Integration[]): AddedByBuild {
  return (site, declarationId, scheme) => site === origin && declarations.some((declaration) => declaration.type === 'protocol' && declaration.id === declarationId && declaration.schemes.includes(scheme))
}
