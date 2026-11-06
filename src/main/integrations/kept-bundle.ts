// Whether pinning other files for a site would take the files out from under a grant record this build cannot read. The pin is one bundle for each site, and a
// kept record is held as the file has it, so the files it may run from stay as they are.
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'

export interface KeptBundleDeps {
  readonly integrations: { readonly grants: Pick<IntegrationsService['grants'], 'keepsBundleOf' | 'unreadBundlesOf'> }
  readonly bundles: Pick<IntegrationBundles, 'pinnedHash'>
}

/**
 * Whether a record kept for `origin` runs from files other than the bundle `root`. A record that names its bundle in a form this build cannot read is
 * taken to run from the bundle pinned now, so any other `root` moves it: when in doubt the move is refused.
 */
export async function movesKeptBundle (deps: KeptBundleDeps, origin: string, root: string): Promise<boolean> {
  if (!deps.integrations.grants.keepsBundleOf(origin)) return false
  const named = deps.integrations.grants.unreadBundlesOf(origin, await deps.bundles.pinnedHash(origin))
  return [...named].some((hash) => hash !== root)
}
