// Whether pinning other files for a site would take the files out from under a grant record this build cannot read. The pin is one bundle for each site, and a
// kept record is held as the file has it, so the files it may run from stay as they are.
import type { UnreadHold } from './entry-codec.js'
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'

export interface KeptBundleDeps {
  readonly integrations: { readonly grants: Pick<IntegrationsService['grants'], 'bundleHoldFor' | 'unreadBundlesOf'> }
  readonly bundles: Pick<IntegrationBundles, 'pinnedHash'>
}

/**
 * How a record kept for `origin` holds the files, when it runs from files other than the bundle `root`: one this build cannot read (`unreadable`), or only
 * readable ones past the most it reads (`past-cap`); undefined when none moves. A record that names its bundle in a form this build cannot read is taken
 * to run from the bundle pinned now, so any other `root` moves it: when in doubt the move is refused.
 */
export async function movesKeptBundle (deps: KeptBundleDeps, origin: string, root: string): Promise<UnreadHold | undefined> {
  const hold = deps.integrations.grants.bundleHoldFor(origin)
  if (hold === undefined) return undefined
  const named = deps.integrations.grants.unreadBundlesOf(origin, await deps.bundles.pinnedHash(origin))
  return [...named].some((hash) => hash !== root) ? hold : undefined
}
