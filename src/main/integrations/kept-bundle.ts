// Whether pinning other files for a site would take the files out from under a grant record this build cannot read. The pin is one bundle for each site, and a
// kept record is held as the file has it, so the files it may run from stay as they are.
import type { IntegrationBundles } from './integration-bundles.js'
import type { IntegrationsService } from './integrations-service.js'
import type { KeptBundleKind } from './kept-words.js'

export interface KeptBundleDeps {
  readonly integrations: { readonly grants: Pick<IntegrationsService['grants'], 'bundleHoldFor' | 'unreadBundlesOf'> }
  readonly bundles: Pick<IntegrationBundles, 'pinnedHash'>
}

/**
 * How a record kept for `origin` holds the site's files, or undefined when none does: `named` and `pinned` for records this build cannot read, `past-cap` for
 * readable ones that only stand past the most it reads. A record that names its bundle as text holds that bundle. One that writes it in a form this build cannot read
 * as text is taken to run from the bundle pinned now, so it holds the site's files only while some are pinned: with none, nothing it could run from can move.
 */
export async function keptBundleOf (deps: KeptBundleDeps, origin: string): Promise<KeptBundleKind | undefined> {
  const { grants } = deps.integrations
  const hold = grants.bundleHoldFor(origin)
  if (hold === undefined) return undefined
  if (hold === 'past-cap') return 'past-cap'
  if (grants.unreadBundlesOf(origin).size > 0) return 'named'
  return await deps.bundles.pinnedHash(origin) === undefined ? undefined : 'pinned'
}

/** How a record kept for `origin` holds the files that pinning `root` would move, or undefined when it moves none. When in doubt the move is refused. */
export async function movesKeptBundle (deps: KeptBundleDeps, origin: string, root: string): Promise<KeptBundleKind | undefined> {
  const { grants } = deps.integrations
  const hold = grants.bundleHoldFor(origin)
  if (hold === undefined) return undefined
  const named = grants.unreadBundlesOf(origin, await deps.bundles.pinnedHash(origin))
  if (![...named].some((hash) => hash !== root)) return undefined
  if (hold === 'past-cap') return 'past-cap'
  return grants.unreadBundlesOf(origin).size > 0 ? 'named' : 'pinned'
}
