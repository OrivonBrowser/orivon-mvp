// What a profile's choices need to know of the sites a build adds at its first start: where each one's integrations are added from, and which declarations. Published by the
// install (`../install/integration-install-subsystem.ts`) as `ctx.preinstalledAdds`, from the build's own list, so a choice held under an older name is read without waiting
// for the site's rows to be added.

export interface PreinstalledAdd {
  /** The origin the site's integrations are added from: a row's id is this, `#`, and the declaration's id. */
  readonly origin: string
  /** The ids of the declarations the build adds from the site. */
  readonly ids: readonly string[]
}
