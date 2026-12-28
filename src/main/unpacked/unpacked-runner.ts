// The install's own deps with the few parts a folder swaps: where the manifest and the files come from, who is said to publish them, how the question names
// them and the one flag that lets the plan accept the folder's origin. Nothing else is replaced, so the plan, the fetch and verify with the bundle caps, the checks
// in a sealed host, the question and the ordered writes with their undo are the ones every install meets. The deps made here are handed to the install runner
// and the update path only; no request carries them, so no page, message or test hook can ask for this path.
import { originFromUrl } from '../../broker/policy/origin.js'
import { fetchManifestAtRoot } from '../../loader/fetch/manifest-at-root.js'
import type { InstallRunDeps } from '../integrations/install-runner.js'
import { bundlesNamedBy, createIntegrationBundles } from '../integrations/integration-bundles.js'
import type { PublisherReader } from '../integrations/publisher-reader.js'
import { FILES_RESOLVER, filesFetch } from '../shipped-bundle/files-fetch.js'
import type { FolderRead } from './folder-read.js'

/** `install`'s deps for the folder `read`: the person's install, except what a site's own install uses and a folder's must not (the look at a site's updates, the extensions a site carries). */
export function unpackedRunnerDeps (install: InstallRunDeps, userData: string, read: Extract<FolderRead, { readonly ok: true }>): InstallRunDeps & { readonly publisher: PublisherReader } {
  const { updates: _updates, siteExtensions: _siteExtensions, ...base } = install
  const { origin, files, path } = read
  const fetch = filesFetch(origin, files)
  return {
    ...base,
    loader: {
      ...(base.loader.pinFor === undefined ? {} : { pinFor: base.loader.pinFor }),
      readManifest: async (hintedUrl) => {
        if (originFromUrl(hintedUrl) !== origin) return { kind: 'unread', reason: `${hintedUrl} is not the folder this install holds` }
        const manifest = await fetchManifestAtRoot(fetch, FILES_RESOLVER, origin, undefined)
        return manifest.kind === 'app' ? { kind: 'app', canonicalOrigin: origin, manifest: manifest.manifest, bytes: manifest.bytes, content: undefined } : manifest
      }
    },
    bundles: createIntegrationBundles({ userData, fetch, resolve: FILES_RESOLVER, now: base.now, named: () => bundlesNamedBy(base.integrations.grants) }),
    // No site publishes a folder, so there is nobody to compare a later read with; and no provider has rated it.
    publisher: async () => ({ ok: true, publisher: { kind: 'unobservable' } }),
    softeningFor: async () => ({ level: undefined, badge: undefined }),
    connectionOf: async () => 'not rated',
    source: { kind: 'unpacked', folder: path },
    unpacked: true
  }
}
