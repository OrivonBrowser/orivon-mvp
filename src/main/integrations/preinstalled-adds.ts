// What a profile's choices need to know of the sites a build adds at its first start: where each one's integrations are added from, and which declarations. Published by the
// install (`../install/integration-install-subsystem.ts`) as `ctx.preinstalledAdds`, from the build's own list, so a choice held under an older name is read without waiting
// for the site's rows to be added.

export interface PreinstalledAdd {
  /** The origin the site's integrations are added from: a row's id is this, `#`, and the declaration's id. */
  readonly origin: string
  /** The ids of the declarations the build adds from the site. */
  readonly ids: readonly string[]
}

/**
 * Whether the build itself adds the declaration `declarationId` from the site `origin`: the build's list names both. What the build adds is the browser's own, so a row of it is not
 * held back for what the system does with a scheme's links (`scheme-holder.ts`); a declaration the person adds from any other site, or one the list does not name, is not the build's.
 */
export type AddedByBuild = (origin: string, declarationId: string) => boolean

/** The question over `adds`, the build's own list. */
export function addedByBuildOf (adds: readonly PreinstalledAdd[]): AddedByBuild {
  return (origin, declarationId) => adds.some((add) => add.origin === origin && add.ids.includes(declarationId))
}
