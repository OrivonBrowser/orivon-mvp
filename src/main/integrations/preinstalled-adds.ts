// What a profile's choices need to know of the sites a build adds at its first start: where each one's integrations are added from, and which declarations. Published by the
// install (`../install/integration-install-subsystem.ts`) as `ctx.preinstalledAdds`, from the build's own list, so a choice held under an older name is read without waiting
// for the site's rows to be added. It also says which protocol rows of those declarations are the build's own (`addedByBuildOf`).
import type { Integration } from '../../contracts/index.js'
import type { AddedByBuild } from './scheme-holder.js'

export interface PreinstalledAdd {
  /** The origin the site's integrations are added from: a row's id is this, `#`, and the declaration's id. */
  readonly origin: string
  /** The ids of the declarations the build adds from the site. */
  readonly ids: readonly string[]
  /** The id among `ids` of the search engine that finds the site that provides a standard by its code. */
  readonly findsProviders?: string
}

/** The rows of the search engines that find a provider by its code, as the sites the build adds say, in the build's order. */
export const providerFindersOf = (adds: readonly PreinstalledAdd[]): readonly string[] =>
  adds.flatMap(({ origin, findsProviders }) => findsProviders === undefined ? [] : [`${origin}#${findsProviders}`])

/** The question over `declarations`, the integrations the packet of `origin` lists as its checked files declare them: protocol rows of their schemes, and no others, are the build's. */
export function addedByBuildOf (origin: string, declarations: readonly Integration[]): AddedByBuild {
  return (site, declarationId, scheme) => site === origin && declarations.some((declaration) => declaration.type === 'protocol' && declaration.id === declarationId && declaration.schemes.includes(scheme))
}
